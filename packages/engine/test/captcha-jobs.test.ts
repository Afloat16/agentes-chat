import { afterEach, beforeEach, expect, test } from "bun:test";
import type { CaptchaSolver } from "@agenteschat/adapters";
import { type Database, eq, schema } from "@agenteschat/db";
import { createTestDatabase } from "@agenteschat/db/testing";
import {
  type CaptchaJobDeps,
  captchaResultText,
  runCaptchaJob,
  runCaptchaJobOrGiveUp,
} from "../src/browser/captcha-jobs";
import { setManagedCaptchaBlocklist } from "../src/browser/captcha-policy";

let db: Database;
let close: () => Promise<void>;
let orgId: string;
let agentId: string;
let attemptId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDatabase());
  setManagedCaptchaBlocklist([]);
  const [org] = await db.insert(schema.organizations).values({ name: "Example" }).returning();
  if (!org) throw new Error("no workspace");
  const [agent] = await db
    .insert(schema.agents)
    .values({ orgId: org.id, name: "Browser", handle: "browser", model: "test-model" })
    .returning();
  if (!agent) throw new Error("no agent");
  orgId = org.id;
  agentId = agent.id;
  const [machine] = await db.insert(schema.machines).values({ orgId, name: "Test computer" }).returning();
  if (!machine) throw new Error("no machine");
  const [attempt] = await db
    .insert(schema.captchaAttempts)
    .values({
      orgId,
      agentId,
      origin: "https://example.com",
      pageUrl: "https://example.com/challenge",
      kind: "hcaptcha_standard",
      sitekey: "public-sitekey",
      challengeFingerprint: "fingerprint",
      widgetId: "widget",
      widgetExpiresAt: new Date(Date.now() + 90_000),
      policyVersion: 1,
      machineId: machine.id,
      provider: "ninetile",
      providerAttemptId: "provider-job",
      state: "submit_unknown",
      reconciliationRequired: true,
      reservedNanoUsd: 1_000_000,
      maximumChargeNanoUsd: 1_000_000,
      deadlineAt: new Date(Date.now() + 90_000),
      completedAt: new Date(),
      descriptor: { request: { disclosures: ["page_url", "sitekey", "user_agent"] } },
    })
    .returning();
  if (!attempt) throw new Error("no attempt");
  attemptId = attempt.id;
  await db.insert(schema.captchaBudgetMonths).values({
    orgId,
    periodStart: new Date()
      .toISOString()
      .slice(0, 10)
      .replace(/-\d{2}$/, "-01"),
    reservedNanoUsd: 1_000_000,
  });
});
afterEach(async () => {
  setManagedCaptchaBlocklist([]);
  await close();
});

function deps(solver: CaptchaSolver, reports: string[] = []): CaptchaJobDeps {
  return {
    db,
    solvers: { ninetile: solver },
    providerOrder: () => ["ninetile"],
    hub: {
      call: async (_machineId: string, request: { op: string }) => {
        if (request.op === "browser.captcha.apply") return { status: "applied" };
        if (request.op === "browser.captcha.detect") return { status: "cleared" };
        return { success: true, data: { url: "https://example.com/done" } };
      },
    } as never,
    freshRead: async () => ({ url: "https://example.com/done" }),
    report: async (_provider, id, outcome) => {
      reports.push(`${id}:${outcome}`);
    },
  };
}

const solved: CaptchaSolver = {
  id: "ninetile",
  capabilities: () => ({ kinds: ["hcaptcha_standard"], disclosures: [], maxChargeNanoUsd: 1_000_000 }),
  submit: async () => {
    throw new Error("must not resubmit");
  },
  poll: async () => ({
    status: "solved",
    providerAttemptId: "provider-job",
    artifact: { token: "P1_ephemeral-test-token", userAgent: "Mozilla/test" },
    chargedNanoUsd: 700_000,
  }),
  cancel: async () => ({ status: "cancelled" }),
};

test("a known unknown submission reconciles by provider id, without another paid submission", async () => {
  let submissions = 0;
  const solver: CaptchaSolver = {
    ...solved,
    submit: async () => {
      submissions++;
      throw new Error("must not resubmit");
    },
  };
  const reports: string[] = [];
  await expect(runCaptchaJob(deps(solver, reports), attemptId, orgId)).resolves.toBeUndefined();
  expect(submissions).toBe(0);
  const [row] = await db.select().from(schema.captchaAttempts).where(eq(schema.captchaAttempts.id, attemptId));
  expect(row?.state).toBe("accepted");
  expect(row?.actualNanoUsd).toBe(700_000);
  const [month] = await db.select().from(schema.captchaBudgetMonths).where(eq(schema.captchaBudgetMonths.orgId, orgId));
  expect(month?.spentNanoUsd).toBe(700_000);
  expect(month?.reservedNanoUsd).toBe(0);
  expect(reports).toEqual(["provider-job:accepted"]);
});

test("an unknown provider id with no recoverable artifact remains a manual, sanitized result", () => {
  expect(
    captchaResultText({
      state: "submit_unknown",
      origin: "https://example.com",
    } as never).content,
  ).not.toContain("P1_ephemeral-test-token");
});

test("an operator block stops new provider work and requests the manual path", async () => {
  setManagedCaptchaBlocklist(["example.com"]);
  let submissions = 0;
  const solver: CaptchaSolver = {
    ...solved,
    submit: async () => {
      submissions++;
      throw new Error("must not submit on an operator-blocked site");
    },
  };
  await runCaptchaJob(deps(solver), attemptId, orgId);
  expect(submissions).toBe(0);
});

async function unsubmitted(deadlineAt: Date) {
  await db
    .update(schema.captchaAttempts)
    .set({
      state: "policy_checked",
      provider: null,
      providerAttemptId: null,
      reservedNanoUsd: 0,
      reconciliationRequired: false,
      completedAt: null,
      deadlineAt,
    })
    .where(eq(schema.captchaAttempts.id, attemptId));
}

async function attempt() {
  const [row] = await db.select().from(schema.captchaAttempts).where(eq(schema.captchaAttempts.id, attemptId));
  return row;
}

test("an unsubmitted attempt past its deadline ends stale without reserving or submitting", async () => {
  await unsubmitted(new Date(Date.now() - 1_000));
  let submissions = 0;
  const solver: CaptchaSolver = {
    ...solved,
    submit: async () => {
      submissions++;
      throw new Error("must not submit after the deadline");
    },
  };
  await runCaptchaJob(deps(solver), attemptId, orgId);
  expect(submissions).toBe(0);
  const row = await attempt();
  expect(row?.state).toBe("stale");
  expect(row?.errorClass).toBe("expired_before_submission");
  expect(row?.provider).toBeNull();
  expect(row?.completedAt).not.toBeNull();
});

test("a job that fails for good ends its unsubmitted attempt and hands the failure to the waiting run", async () => {
  await unsubmitted(new Date(Date.now() + 60_000));
  const [run] = await db
    .insert(schema.agentRuns)
    .values({
      orgId,
      agentId,
      channelId: crypto.randomUUID(),
      threadRootId: crypto.randomUUID(),
      triggerMessageId: crypto.randomUUID(),
      trigger: "mention",
      hop: 1,
      status: "waiting_input",
      transcript: { pending: { calls: [{ toolUseId: "call-1", name: "browser_solve", waitId: attemptId }] } },
    })
    .returning();
  if (!run) throw new Error("no run");
  await db.update(schema.captchaAttempts).set({ runId: run.id }).where(eq(schema.captchaAttempts.id, attemptId));
  // No solver for the configured provider: every try throws a retryable error.
  const broken: CaptchaJobDeps = { ...deps(solved), solvers: {} };

  await expect(runCaptchaJobOrGiveUp(broken, attemptId, orgId, { finalAttempt: false })).rejects.toThrow();
  expect((await attempt())?.state).toBe("policy_checked");

  await expect(runCaptchaJobOrGiveUp(broken, attemptId, orgId, { finalAttempt: true })).rejects.toThrow();
  const row = await attempt();
  expect(row?.state).toBe("failed");
  expect(row?.errorClass).toBe("advance_failed");
  expect(row?.completedAt).not.toBeNull();
  const [resumed] = await db.select().from(schema.agentRuns).where(eq(schema.agentRuns.id, run.id));
  const call = (resumed?.transcript as { pending?: { calls: { result?: { isError: boolean } }[] } } | undefined)
    ?.pending?.calls[0];
  expect(call?.result?.isError).toBe(true);
  const jobs = await db.select().from(schema.outbox).where(eq(schema.outbox.kind, "agent_run.execute"));
  expect(jobs).toHaveLength(1);
});
