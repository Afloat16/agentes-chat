import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { editorsSummary } from "@agenteschat/client/lib/audience";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { agent, translator } from "./fixtures";

// An agent's "Who can edit" on the phone (ADR 0085 addendum of 2026-11-17): the web's choice and words, on a pushed
// screen of its own opened from Edit agent.
const ROOT = join(import.meta.dir, "..", "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
/** The source with every run of white space as one space, for checks across a formatter's line breaks. */
const flat = (path: string) => read(path).replace(/\s+/g, " ");

const SCREEN = "src/features/agents/AgentEditorsScreen.tsx";

const people: Record<string, string> = { "u-ana": "Ana Souza", "u-bruno": "Bruno Lima" };
const roles: Record<string, string> = { "r-support": "Suporte" };
const nameOf = (id: string) => people[id];
const roleName = (id: string) => roles[id];
const nina = agent({
  id: "a-nina",
  name: "Nina",
  ownerUserId: "u-ana",
  editors: { userIds: ["u-bruno"], roleIds: ["r-support"] },
});

describe("Who can edit on the phone", () => {
  test("who doesn't see how it works reads no editors: the screen says its workings are kept, as its public card", async () => {
    // The server blanks its editors for them (ADR 0085 addendum of 2026-11-17): "Only who looks after it" would be wrong.
    const screen = flat(SCREEN);
    expect(screen).toContain("{seesDetails(agent) ? (");
    expect(screen).toContain('<GroupedFooter>{t("profile.detailsHidden", g)}</GroupedFooter>');
    const hiddenFrom = { ...nina, seesDetails: false, editors: { userIds: [], roleIds: [] } };
    const en = await translator("en");
    expect(editorsSummary(en, hiddenFrom, nameOf, roleName)).toBe("Only who looks after it");
    expect(en("profile.detailsHidden", agentGrammar("Nina"))).toBe(
      "Only the people Nina answers, whoever can edit it, its owner and admins see its instructions, tools, memory and usage.",
    );
  });
});
