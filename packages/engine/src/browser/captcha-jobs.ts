import type { CaptchaSolver, PubSub } from "@agenteschat/adapters";
import { and, type Database, eq, schema } from "@agenteschat/db";
import { NotFoundError } from "../errors";
import type { MachineCaller } from "../machine-hub";
import {
  BusyJobError,
  enqueue,
  isHandback,
  isRetryable,
  type JobContext,
  type JobHandlers,
  PermanentJobError,
} from "../outbox";
import { resumeRunWithResult } from "../run-resume";
import {
  advanceCaptchaAttempt,
  type CaptchaAttemptRow,
  type CaptchaRecoveryDeps,
  cancelCaptchaAttempt,
  createCaptchaFallback,
  endUnsubmittedCaptchaAttempt,
  getCaptchaAttempt,
  pollCaptchaAttempt,
} from "./captcha";
import { captchaDisabledByManagedPolicy } from "./captcha-policy";
import { type CaptchaFreshRead, captchaAgentScope, captchaRunnerOperations } from "./captcha-runner";

export const CAPTCHA_POLL_JOB = "captcha.poll";
export const CAPTCHA_ADVANCE_JOB = "captcha.advance";
const { captchaAttempts } = schema;

export interface CaptchaJobDeps {
  db: Database;
  pubsub?: PubSub;
  hub: Pick<MachineCaller, "call">;
  solvers: Record<string, CaptchaSolver>;
  providerOrder(kind: CaptchaAttemptRow["kind"]): string[];
  freshRead(row: CaptchaAttemptRow, scope: Awaited<ReturnType<typeof captchaAgentScope>>): Promise<CaptchaFreshRead>;
  report?(
    provider: string,
    providerAttemptId: string,
    outcome: "accepted" | "rejected" | "unknown" | "unused" | "error",
  ): Promise<void>;
  now?: () => Date;
}

export function captchaResultText(row: CaptchaAttemptRow): { content: string; isError: boolean } {
  if (row.state === "accepted") {
    return {
      content: `Automatic verification on ${row.origin} succeeded and the page was read again. Check the intended action before continuing; ordinary approvals still apply.`,
      isError: false,
    };
  }
  const messages: Record<string, string> = {
    ...(row.state === "manual_required" ? manualText(row) : {}),
    score_too_low: "The verification score or action did not meet this site's policy.",
    rejected: "The target did not accept the automatic verification.",
    stale: "The challenge changed or its application expired. Detect it again before deciding whether to ask a person.",
    submit_unknown: "The provider outcome is uncertain and needs reconciliation; no second submission was made.",
    cancelled: "Automatic verification was cancelled.",
    budget_exceeded: "The workspace verification allowance is exhausted.",
  };
  return {
    content: `${messages[row.state] ?? `Automatic verification could not complete (${row.state}).`} Use browser_read to check the page, then browser_ask_person if you still need help.`,
    isError: true,
  };
}

function manualText(row: CaptchaAttemptRow): Record<string, string> {
  const text =
    row.errorClass === "form"
      ? "The page's form for this verification is one a person sends (several ways to send it, or a payment or deletion), so nothing was sent."
      : row.errorClass === "verification_unclear"
        ? "The form was sent once, but the page didn't clearly show whether the site accepted it. It was not sent again."
        : row.providerAttemptId && !row.appliedAt
          ? "The browser couldn't put the verification into the page, so nothing was sent to the site."
          : null;
  return text ? { manual_required: text } : {};
}

type CaptchaFeedback = "accepted" | "rejected" | "unknown" | "unused" | "error";

/**
 * What the provider is told: `rejected` only when the target answered the submission with the challenge again (or a
 * low score), never for the browser's own failure (`error`) or an artifact the target never got (`unused`).
 */
export function captchaFeedback(row: CaptchaAttemptRow): CaptchaFeedback | null {
  if (row.state === "accepted") return "accepted";
  if (row.state === "rejected" || row.state === "score_too_low") return "rejected";
  if (row.state !== "stale" && row.state !== "manual_required") return null;
  // A restart mid-application can't say whether the form went.
  if (row.appliedAt || row.errorClass === "artifact_lost_on_recovery") return "unknown";
  return row.state === "stale" || row.errorClass === "form" ? "unused" : "error";
}

export async function resumeCaptchaRun(
  deps: Pick<CaptchaJobDeps, "db" | "pubsub">,
  row: CaptchaAttemptRow,
): Promise<void> {
  if (!row.runId) return;
  await resumeRunWithResult(deps.db, {
    runId: row.runId,
    waitId: row.id,
    result: captchaResultText(row),
    pubsub: deps.pubsub,
  });
}

export async function enqueueCaptchaAttempt(db: Database, row: CaptchaAttemptRow, delayMs = 0): Promise<void> {
  await enqueue(db, {
    orgId: row.orgId,
    kind: CAPTCHA_ADVANCE_JOB,
    payload: { orgId: row.orgId, attemptId: row.id },
    dedupeKey: `captcha.advance:${row.id}`,
    runAt: new Date(Date.now() + delayMs),
    maxAttempts: 8,
  });
}

async function recoveryDeps(deps: CaptchaJobDeps, row: CaptchaAttemptRow): Promise<CaptchaRecoveryDeps> {
  const scope = await captchaAgentScope(deps.db, row.orgId, row.agentId);
  const runner = captchaRunnerOperations({ hub: deps.hub, freshRead: deps.freshRead });
  return {
    db: deps.db,
    solvers: deps.solvers,
    providerOrder: deps.providerOrder,
    apply: (attempt, artifact) => runner.apply(attempt, scope, artifact),
    verify: (attempt, applied) => runner.verify(attempt, scope, applied),
    ...(deps.now ? { now: deps.now } : {}),
  };
}

export async function runCaptchaJob(deps: CaptchaJobDeps, attemptId: string, orgId: string): Promise<void> {
  let row = await getCaptchaAttempt(deps.db, orgId, attemptId);
  if (
    (await captchaDisabledByManagedPolicy(deps.db, orgId, row.origin, row.pageUrl)) &&
    ![
      "accepted",
      "manual_required",
      "failed",
      "expired",
      "cancelled",
      "rejected",
      "budget_exceeded",
      "stale",
      "score_too_low",
      "unsupported",
      "submit_unknown",
    ].includes(row.state)
  ) {
    row = await cancelCaptchaAttempt(await recoveryDeps(deps, row), orgId, attemptId).catch(async () => {
      const [manual] = await deps.db
        .update(captchaAttempts)
        .set({
          state: "manual_required",
          errorClass: "operator_blocked",
          completedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(and(eq(captchaAttempts.id, row.id), eq(captchaAttempts.orgId, orgId)))
        .returning();
      if (!manual) throw new NotFoundError("Verification attempt not found");
      return manual;
    });
    await resumeCaptchaRun(deps, row);
    return;
  }
  if (
    [
      "accepted",
      "manual_required",
      "failed",
      "expired",
      "cancelled",
      "rejected",
      "budget_exceeded",
      "stale",
      "score_too_low",
      "unsupported",
    ].includes(row.state)
  ) {
    await resumeCaptchaRun(deps, row);
    return;
  }
  if (row.state === "submit_unknown" && !(row.provider && row.providerAttemptId)) {
    await resumeCaptchaRun(deps, row);
    return;
  }
  let retryInMs = 2_000;
  if (row.state === "submitted") {
    row = await pollCaptchaAttempt(await recoveryDeps(deps, row), orgId, attemptId, (delayMs) => {
      retryInMs = delayMs;
    });
  } else row = await advanceCaptchaAttempt(await recoveryDeps(deps, row), orgId, attemptId);
  if (row.state === "submitted") throw new BusyJobError("Verification provider is still working", retryInMs);
  if ((row.state === "failed" || row.state === "expired") && deps.providerOrder(row.kind)[row.attemptOrdinal + 1]) {
    const next = await createCaptchaFallback(await recoveryDeps(deps, row), orgId, row.id);
    await enqueueCaptchaAttempt(deps.db, next);
    return;
  }
  const feedback = captchaFeedback(row);
  if (row.provider && row.providerAttemptId && feedback) {
    await deps.report?.(row.provider, row.providerAttemptId, feedback).catch(() => undefined);
  }
  await resumeCaptchaRun(deps, row);
}

/**
 * `runCaptchaJob`, and when its job fails for good: an attempt no provider was sent ends as failed and its run gets
 * the result, instead of staying open (it would hold the agent's at-once limit and leave the run waiting).
 */
export async function runCaptchaJobOrGiveUp(
  deps: CaptchaJobDeps,
  attemptId: string,
  orgId: string,
  ctx: Pick<JobContext, "finalAttempt">,
): Promise<void> {
  try {
    await runCaptchaJob(deps, attemptId, orgId);
  } catch (error) {
    if (isHandback(error) || (!ctx.finalAttempt && isRetryable(error))) throw error;
    const row = await endUnsubmittedCaptchaAttempt(deps, orgId, attemptId, {
      state: "failed",
      errorClass: "advance_failed",
    }).catch(() => null);
    if (row?.completedAt) await resumeCaptchaRun(deps, row);
    throw error;
  }
}

export function captchaJobHandlers(deps: CaptchaJobDeps): JobHandlers {
  return {
    [CAPTCHA_ADVANCE_JOB]: async (job, ctx) => {
      if (!job.orgId || typeof job.payload.attemptId !== "string")
        throw new PermanentJobError("Invalid CAPTCHA attempt job");
      await runCaptchaJobOrGiveUp(deps, job.payload.attemptId, job.orgId, ctx);
    },
    [CAPTCHA_POLL_JOB]: async (job, ctx) => {
      if (!job.orgId || typeof job.payload.attemptId !== "string")
        throw new PermanentJobError("Invalid CAPTCHA poll job");
      await runCaptchaJobOrGiveUp(deps, job.payload.attemptId, job.orgId, ctx);
    },
  };
}
