import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { approvalPhase, PHASE_STATUS } from "@agenteschat/client/lib/approval-card";
import { askKindWords } from "@agenteschat/client/lib/approval-words";
import { approvalDoingLine } from "../../src/features/activity/logic";
import { approvalWrites } from "../../src/features/approvals/logic";
import { approvalAsksMe } from "../../src/features/chat/logic";
import { approval, translator } from "./fixtures";

const read = (path: string) => readFileSync(join(import.meta.dir, "../../src/features", path), "utf8");
/** A function's source, up to the next one at the file's top level. */
const fn = (source: string, name: string) => {
  const start = source.indexOf(`function ${name}(`);
  expect({ name, found: start >= 0 }).toEqual({ name, found: true });
  const end = source.slice(start + 1).search(/\n(?:export )?function /);
  return source.slice(start, end < 0 ? undefined : start + 1 + end);
};

describe("the phone's request, read in the order it is decided (ADR 0273)", () => {
  test("what a request will write: a description, a message a connector sends with its subject, nothing for a merge", () => {
    const pull = approval({
      id: "d",
      tool: "github_update_pull_request",
      connector: "github",
      params: { owner: "acme", repo: "loja", pull_number: 128, body: "## Build\n\n- Ready" },
    });
    expect(approvalWrites(pull)).toEqual({ kind: "description", text: "## Build\n\n- Ready" });
    const letter = approval({
      id: "l",
      tool: "gmail_send_email",
      connector: "gmail",
      params: { to: "ana@acme.com", subject: "Proposal", body: "Hi Ana" },
    });
    expect(approvalWrites(letter)).toEqual({ kind: "message", text: "**Proposal**\n\nHi Ana" });
    const merge = approval({ id: "m", connector: "github", params: { owner: "acme", repo: "loja", pull_number: 42 } });
    expect(approvalWrites(merge)).toBeNull();
  });

  test("Atividade says what the agent wants to do: its name on line 1, the action under it, the sentence read aloud", async () => {
    const pt = await translator("pt-BR");
    expect(approvalDoingLine(pt, "Ada", "atualizar a descrição do PR #128", "pt-BR")).toEqual({
      title: "Ada",
      action: "Quer atualizar a descrição do PR #128",
      whole: "Ada quer atualizar a descrição do PR #128",
    });
    const en = await translator("en");
    expect(approvalDoingLine(en, "Ada", "merge PR #42", "en")).toEqual({
      title: "Ada",
      action: "Wants to merge PR #42",
      whole: "Ada wants to merge PR #42",
    });
    // A row shows when it was asked, never the time left, an approval or any other request.
    const row = fn(read("activity/ActivityScreen.tsx"), "WaitingRow");
    expect(row).not.toContain("timeLeft(");
    expect(row).toContain("time={when.short(asked)}");
    expect(row).toContain('card.kind === "approval" ? (request?.createdAt ?? n.createdAt) : n.updatedAt');
    expect(row).toContain("approvalDoingLine(t, name, approvalDoing(t, request, i18n.language), i18n.language)");
  });

  test("only an approval addressed to me asks for my approval", async () => {
    const t = await translator("pt-BR");
    const request = approval({ id: "merge", canDecide: true });
    expect(askKindWords(t, "approval", approvalAsksMe(request))).toBe("Pede sua aprovação");
    expect(askKindWords(t, "approval", approvalAsksMe(request, true))).toBe("Pede aprovação");
    expect(askKindWords(t, "approval", approvalAsksMe({ canDecide: false }))).toBe("Pede aprovação");
  });

  test("a secret's card says only what the person needs: what, where they know it, the field, one Vault line", () => {
    const card = read("chat/SecretCard.tsx");
    // What it is on the card's head, in words; where only when it's a place the person knows; never how it travels. No
    // icon on a tile inside the card.
    expect(card).toContain("heading={{ title: label, where: where || null }}");
    for (const gone of ["SiteIcon", "IconTile"]) expect([gone, card.includes(gone)]).toEqual([gone, false]);
    expect(card).toContain('r.username ? t("secret.accountShort", { username: r.username }) : null');
    for (const gone of ["secretWhere", "secret.private", "mobile.vault.card.codeNote", "ExpiryLine", "ToggleSwitch"])
      expect([gone, card.includes(gone)]).toEqual([gone, false]);
    // The Vault in one line naming the agent that asked, its box on the words' first line, nothing to choose.
    expect(card).toContain('t("vault.card.saveFor", { agent: agentName })');
    expect(card).toContain('<LineIcon variant="footnote" size={18} mark>');
    for (const gone of ["vault.card.change", "AgentPickSheet", "Segmented", "setScope"])
      expect([gone, card.includes(gone)]).toEqual([gone, false]);
    // A username only where the agent named no account for a site's login, and what the Vault keeps before any field.
    expect(card).toContain("const withUsername = asksUsername(r);");
    expect(card).toContain("{typing && withUsername ? (");
    expect(card).toContain('t("vault.card.already", { agent: agentName })');
    // Send, the card's one strong button, then Decline beside it, a key of the card: the request cards' decision. With
    // what the Vault keeps to pick from, "Use another" is the last of those lines and Decline stands alone.
    const foot = card.slice(card.indexOf("<AskButtons"), card.indexOf("</AskFoot>")).replace("typing ? (", "");
    expect(foot).toMatch(/^<AskButtons\s+request\s/);
    expect(foot.indexOf('label={t("secret.send")}')).toBeLessThan(foot.indexOf('label={t("secret.decline")}'));
    expect(foot).not.toContain(" wide");
    expect(foot).not.toContain("tint=");
    expect(foot).not.toContain("vault.card.another");
    expect(foot).toContain('variant="ghost"');
    expect(card).toContain(
      'other={another ? null : { label: t("vault.card.another"), onPress: () => setAnother(true) }}',
    );
  });

  test("the phases the web and the phone read a request by live in the client, one word each", () => {
    expect(approvalPhase(approval({ id: "p" }))).toBe("waiting");
    const now = Date.now();
    const refused = approval({ id: "r", status: "refused", decidedAt: new Date(now).toISOString() });
    expect(approvalPhase(refused, now)).toBe("refused");
    const ran = approval({ id: "a", status: "approved", decidedAt: new Date(now).toISOString(), executedAt: "x" });
    expect(PHASE_STATUS[approvalPhase(ran, now) as Exclude<ReturnType<typeof approvalPhase>, "waiting">]).toBe(
      "approved",
    );
  });
});
