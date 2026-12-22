import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { recoveryActions } from "../../src/features/chat/logic";
import { movedOnKey, stoppedRunsKey, stoppedRunsOf } from "../../src/features/chat/stopped-runs";
import { chatScreenSource } from "./chat-screen-source";
import { message } from "./fixtures";

const src = (path: string) => readFileSync(join(import.meta.dir, "../../src", path), "utf8");

const ada = { type: "agent" as const, id: "ada" };
const notice = (id: string, runId: string, reason: string | null = null) =>
  message({
    id,
    author: ada,
    meta: {
      notice: {
        kind: "run_stopped",
        text: "stopped",
        refs: { runId, byUserId: "me", byName: "Ana", label: "Fix the CI", was: "working", reason },
      },
    },
  });
const reply = (id: string, runId: string, meta: Record<string, unknown> = { canceled: { byUserId: "me" } }) =>
  message({ id, author: ada, agentRunId: runId, meta });

describe("one stop, one pill", () => {
  test("a stop notice whose stopped reply is here goes into that reply's pill", () => {
    const runs = stoppedRunsOf([reply("m1", "r1"), notice("n1", "r1", "wrong repo")]);
    expect([...runs.keys()]).toEqual(["r1"]);
    expect(runs.get("r1")?.notice).toMatchObject({ byUserId: "me", byName: "Ana", reason: "wrong repo" });
    expect(runs.get("r1")?.message.id).toBe("n1");
  });

  test("stopped while queued (no reply), or a reply that wasn't stopped: the notice keeps its own pill", () => {
    expect(stoppedRunsOf([notice("n1", "r1")]).size).toBe(0);
    expect(stoppedRunsOf([reply("m1", "r1", {}), notice("n1", "r1")]).size).toBe(0);
    // Media an agent posts after its reply carries the run too, but is never the reply.
    expect(stoppedRunsOf([reply("m2", "r1", { canceled: {}, mediaAfter: "m1" }), notice("n1", "r1")]).size).toBe(0);
    // A reply with no notice here has nothing to merge.
    expect(stoppedRunsOf([reply("m1", "r1")]).size).toBe(0);
  });

  test("the rows redraw when a reason is said, not on every message", () => {
    const before = stoppedRunsKey(stoppedRunsOf([reply("m1", "r1"), notice("n1", "r1")]));
    const person = message({ id: "x", author: { type: "person", id: "me" } });
    const more = stoppedRunsKey(stoppedRunsOf([reply("m1", "r1"), notice("n1", "r1"), person]));
    const said = stoppedRunsKey(stoppedRunsOf([reply("m1", "r1"), notice("n1", "r1", "why")]));
    expect(more).toBe(before);
    expect(said).not.toBe(before);
  });

  test("a stop whose agent went on offers no Continue: the list provides which, the row reads it", () => {
    expect(movedOnKey(new Set(["r2", "r1"]))).toBe(movedOnKey(new Set(["r1", "r2"])));
    expect(movedOnKey(new Set(["r1"]))).not.toBe(movedOnKey(new Set()));
    const screen = chatScreenSource();
    expect(screen).toContain("<StopsMovedOnContext.Provider value={stopsMoved}>");
    expect(screen).toContain("stopsMovedOn(");
    const stop = { by: "me", may: true, continued: null, busy: false, movedOn: false };
    expect(recoveryActions(stop)?.showContinue).toBe(true);
    expect(recoveryActions({ ...stop, movedOn: true })?.showContinue).toBe(false);
    expect(recoveryActions({ ...stop, may: false })?.showContinue).toBe(false);
    expect(recoveryActions({ ...stop, by: null })?.showContinue).toBe(false);
    for (const limit of ["steps", "stuck", "failed"] as const) {
      expect(recoveryActions({ ...stop, by: null, limit })?.showContinue).toBe(true);
    }
  });

  test("a provider failure keeps its other actions until a continuation arrives, even on another device", () => {
    const failed = { limit: "failed" as const, by: null, may: true, continued: null, busy: false, movedOn: false };
    expect(recoveryActions({ ...failed, may: false })).toEqual({ showContinue: false });
    expect(recoveryActions({ ...failed, movedOn: true })).toEqual({ showContinue: false });
    expect(recoveryActions({ ...failed, busy: true, movedOn: true })).toEqual({ showContinue: true });
    expect(recoveryActions({ ...failed, continued: "r2" })).toBeNull();
    expect(recoveryActions({ ...failed, continued: "r2", busy: true })).toBeNull();
  });

  test("the conversation's list provides the stops; the notice draws nothing while its reply has them", () => {
    expect(chatScreenSource()).toContain("<StoppedRunsContext.Provider value={stoppedRuns}>");
    const line = src("features/chat/StoppedLine.tsx");
    expect(line).toContain("const inReply = useStoppedRun(notice.runId);\n  if (inReply) return null;");
    expect(line).not.toContain("taskManager.stopped.told");
    const row = src("features/chat/MessageRow.tsx");
    expect(row).toContain("const stop = useStoppedRun(limit ? null : runId);");
    expect(row).toContain("<StopPill");
  });
});

describe("the event pill", () => {
  test("a decided approval is one line in the stream: who decided and what, its date, Cancel as an action, the reason", () => {
    const cards = src("features/chat/cards.tsx");
    const answer = cards.slice(
      cards.indexOf("function useApprovalAnswer("),
      cards.indexOf("function ApprovalGroupAsk("),
    );
    expect(answer).toContain("words: decisionOutcome(t, a, meId, (id) => dir.memberById.get(id)?.name)");
    // When it ended: its decision's time, or an expired one's deadline (expiring records no decision).
    expect(answer).toContain("const endedAt = approvalEndedAt(a);");
    expect(answer).toContain("time: endedAt ? when.short(endedAt) : undefined");
    expect(answer).toContain('label={t("approval.ahead.cancel")}');
    expect(answer).toContain('t("approval.reasonLine", { reason: a.reason })');
    // Decided, it stays its card, alone or with the others of its card: how it ended in the buttons' place, no pill.
    expect(cards).not.toContain("<AskDone");
    expect(cards).toContain("answer={answer}");
    const inline = cards.slice(cards.indexOf("function ApprovalInline("), cards.indexOf("const celebrated"));
    expect(inline).toContain("items.map((item) => asOfNow(item))");
    expect(inline).toContain("useExpired(cardDeadline(current))");
    expect(inline).toContain("if (current.length > 1) return <ApprovalGroupAsk items={current} />");
    expect(inline).toContain("return <ApprovalAsk approval={asOfNow(a)} />");
    // The card stops telling the conversation it waits.
    const asks = src("features/chat/asks.tsx");
    expect(asks).toContain("{pillWords(answer.time ? ");
    expect(asks).toContain("if (!store || !card || ended) return;");
    expect(asks).not.toContain("LinearTransition");
    expect(asks).toContain("<LayoutAnimationConfig skipEntering>");
  });
});
