import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { featureKeysEn } from "../../src/features/i18n/keys.en";
import { featureKeysPtBR } from "../../src/features/i18n/keys.pt-BR";

const SRC = join(import.meta.dir, "..", "..", "src", "features");
const src = (path: string) => readFileSync(join(SRC, path), "utf8");

const at = (tree: object, path: string): unknown =>
  path.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], tree);

/** The phone's words with a personal sibling (ADR 0159): what a person alone reads in place of a team's. */
const PERSONAL = [
  "approval.leaves",
  "approval.trait.external",
  "chats.channelPlaceholder",
  "chats.createChannel",
  "new.channelFine",
  "chat.intent.roleIntro",
  "chat.intent.helloRole",
  "agents.teamSection",
  "connectors.adminsOnly",
] as const;

describe("a personal workspace's words on the phone (ADR 0159)", () => {
  test("each team-worded line has a personal sibling in both languages, with no team or company in it", () => {
    for (const key of PERSONAL) {
      const en = at(featureKeysEn, `${key}Personal`);
      const pt = at(featureKeysPtBR, `${key}Personal`);
      expect({ key, en: typeof en, pt: typeof pt }).toEqual({ key, en: "string", pt: "string" });
      expect(en).not.toBe(at(featureKeysEn, key));
      expect(String(en)).not.toMatch(/\b(team|company|admin)\b/i);
      expect(String(pt)).not.toMatch(/\b(equipe|time|empresa|admin)\b/i);
    }
    // The New sheet's row for a channel names a group conversation.
    expect(featureKeysEn.new.channelPersonal).toBe("Group conversation");
    expect(featureKeysPtBR.new.channelPersonal).toBe("Conversa em grupo");
  });

  test("a request that leaves the workspace says the person's, on the sheet", () => {
    const parts = src("approvals/parts.tsx");
    // The request's one warning (ADR 0273, second addendum of 2026-12-15): what leaves a personal workspace goes to
    // someone else. On the sheet its "See details" opens, never on the card's face.
    expect(parts).toContain('const key = found.warning === "leaves" && personal ? "leavesPersonal" : found.warning;');
    expect(src("chat/cards.tsx")).not.toContain("<ApprovalWarningLine");
    expect(src("approvals/ApprovalSheet.tsx")).toContain("<ApprovalWarningLine approval={a} />");
    // Only "external" has a sibling: the other traits keep their one key.
    expect(parts).toContain(
      'trait === "external" && personal ? "mobile.approval.trait.externalPersonal" : `mobile.approval.trait.',
    );
  });
});
