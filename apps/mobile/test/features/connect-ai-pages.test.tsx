import { expect, test } from "bun:test";
import type { AgentBrain, AiStatus, MachineAccount } from "@agenteschat/client";
import { fakeAgentBrain, fakeMachinesOf } from "../../../web/test/fake-api";
import { ATLAS_ID, asked, controls, meWithRole, ORG_ID, phone, press, seedState, show, words } from "../render";

const { ConnectAiPushed, ConnectAiStart } = await import("../../src/features/ai/ConnectAi");
const { connectAiNow, startConnectAi } = await import("../../src/features/ai/connect-flow");

const account = (id: string, over: Partial<MachineAccount> = {}): MachineAccount => ({
  id,
  kind: "claude_code",
  label: "Claude",
  email: `${id}@example.com`,
  plan: "max",
  status: "active",
  ownerId: "u-walter",
  ownerName: "Walter",
  mine: true,
  usedBy: [],
  usage: null,
  provider: null,
  keyHint: null,
  shared: true,
  ...over,
});
const status = (state: AiStatus["state"]): AiStatus => ({ state, agents: [{ agentId: ATLAS_ID, state }] });

/** Atlas, mine, thinking with nothing (`ai`), with `mine` accounts of mine there, one of João's and a workspace key. */
async function page(
  ui: React.ReactElement,
  { mine = 2, ai = "no_ai" as AiStatus["state"], admin = true, params = {}, brain = {} as Partial<AgentBrain> } = {},
) {
  const state = seedState();
  for (const a of state.agents) a.ownerUserId = "u-walter";
  if (!admin) meWithRole(state, []);
  state.aiStatus = status(ai);
  state.credentials = [
    {
      id: "k1",
      provider: "anthropic",
      label: "Team key",
      keyHint: "7f2a",
      createdAt: "2026-10-01T00:00:00Z",
      revokedAt: null,
    },
  ];
  await show(ui, {
    state,
    params: { agentId: ATLAS_ID, ...params },
    server: (api) => {
      fakeMachinesOf.get(api)?.pair({ id: "machine_1", name: "MacBook" });
      const { update } = api.agents;
      api.agents.update = async (...args) => {
        // On the key, the agent lists nothing of what the person has.
        state.aiStatus = status("ready");
        return update(...args);
      };
      api.agents.brain = async () =>
        fakeAgentBrain(ATLAS_ID, {
          accounts: [
            ...Array.from({ length: mine }, (_, i) => account(`mine${i + 1}`)),
            account("joao", { ownerId: "u-joao", ownerName: "João Silva", mine: false }),
          ],
          ...brain,
        });
    },
  });
  return state;
}
const pushed = (name: "have" | "plans" | "key" | "makers") => {
  const id = startConnectAi({ agentId: ATLAS_ID });
  return { id, ui: <ConnectAiPushed page={name} />, params: { s: id, d: "2" } };
};

const KEY_ROW = "Team key, Claude · ends in 7f2a, Paid per use. It counts against Atlas's budget.";
const WAYS = ["My AI plan, Signs in on the agent's computer, no key", "A key, You pay per use, straight to the maker"];

test("for an agent with no AI, what the person already has comes first, then a plan or a key", async () => {
  await page(<ConnectAiStart />);
  expect(controls()).toEqual([
    "mine1@example.com, Max",
    "mine2@example.com, Max",
    KEY_ROW,
    "Manage or delete keys",
    ...WAYS,
  ]);
  // Someone else's is counted, never offered.
  expect(words()).toContain("1 more of João's accounts only João can give.");
  await press(/^My AI plan/);
  await press(/^A key/);
  expect(phone.opened.map((href) => String(href).split("?")[0])).toEqual(["/connect-ai/plans", "/connect-ai/key"]);
});

test("the workspace's keys are there only for who may add them", async () => {
  await page(<ConnectAiStart />, { admin: false });
  expect(controls()).toEqual(["mine1@example.com, Max", "mine2@example.com, Max", ...WAYS]);
});

test("an agent that already thinks with something lists nothing of what the person has, nor counts anyone's", async () => {
  await page(<ConnectAiStart />, { ai: "ready" });
  expect(controls()).toEqual(WAYS);
  expect(words()).not.toContain("João");
});

test("many are the three with most room and one row that opens them all", async () => {
  await page(<ConnectAiStart />, { mine: 5 });
  expect(controls().slice(0, 4)).toEqual([
    "mine1@example.com, Max",
    "mine2@example.com, Max",
    "mine3@example.com, Max",
    "See all 6 accounts",
  ]);
  await press("See all 6 accounts");
  expect(phone.opened.map((href) => String(href).split("?")[0])).toEqual(["/connect-ai/have"]);
});

test("every account is by whose it is; the one picked is used at once and stays checked, the list as it was", async () => {
  const { ui, params } = pushed("have");
  const state = await page(ui, { mine: 5, params });
  const rows = [...Array.from({ length: 5 }, (_, i) => `mine${i + 1}@example.com, Max`), KEY_ROW];
  expect(controls()).toEqual(rows);
  expect(words()).toMatch(/Yours.*mine5@example\.com.*Workspace key.*Team key.*1 more of João's accounts/);
  await press(KEY_ROW);
  expect(asked(state, "agents.update")).toEqual([[ORG_ID, ATLAS_ID, { credentialId: "k1" }]]);
  expect(controls()).toEqual([...rows.map((r) => `${r} (off)`), "Done"]);
  const checked = [...document.querySelectorAll("[aria-checked=true], [aria-selected=true]")];
  expect(checked.map((el) => el.getAttribute("aria-label"))).toEqual([KEY_ROW]);
});

test("two people with one first name are two groups, each with its own line of what it can't give", async () => {
  const { ui, params } = pushed("have");
  const theirs = (id: string, ownerId: string, over: Partial<MachineAccount> = {}) =>
    account(id, { ownerId, ownerName: `João ${ownerId}`, mine: false, ...over });
  await page(ui, {
    params,
    brain: {
      canUseOthersPlans: true,
      accounts: [
        theirs("a1", "Silva"),
        theirs("a2", "Silva", { usedBy: ["Ada"], shared: false }),
        theirs("b1", "Souza"),
      ],
    },
  });
  const group = "João'sClaude · MaxJoão's";
  expect(words()).toEndWith(`${group}1 more of João's accounts only João can give.${group}`);
});

test("a plan picked opens its page; the key's maker is picked on a page of its own and comes back to the key", async () => {
  const plans = pushed("plans");
  await page(plans.ui, { params: plans.params });
  expect(controls().slice(0, 3)).toEqual(["Claude", "ChatGPT", "Gemini"]);
  await press("ChatGPT");
  expect(phone.opened).toEqual([`/connect-ai/plan?s=${plans.id}&d=3&choice=chatgpt`]);

  const key = pushed("key");
  await page(key.ui, { params: key.params });
  await press("Claude");
  expect(phone.opened).toEqual([`/connect-ai/makers?s=${key.id}&d=3`]);

  const makers = pushed("makers");
  await page(makers.ui, { params: makers.params });
  await press("OpenAI");
  expect(phone.back).toBe(1);
  expect(connectAiNow(makers.id)?.key.provider).toBe("openai");
});
