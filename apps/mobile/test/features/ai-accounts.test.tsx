import { expect, test } from "bun:test";
import type { AgentBrain, AiAccounts, ApiClient, Credential } from "@agenteschat/client";
import { fakeAgentBrain, fakeMachinesOf, LODI_ID, withRightHand } from "../../../web/test/fake-api";
import { ATLAS_ID, asked, controls, field, ORG_ID, phone, press, seedState, show, type, until, words } from "../render";

const { AiAccountsScreen, RenameAiAccountScreen } = await import("../../src/features/ai/AiAccountsScreen");
const { AiAccountScreen } = await import("../../src/features/ai/AiHubScreens");
const { ConnectAiStart } = await import("../../src/features/ai/ConnectAi");

type Account = AiAccounts["accounts"][number];
const EMAIL = "ana@example.com";

/** One of my Claude logins on the office computer, signed out unless said. */
const login = (over: Partial<Account> = {}): Account => ({
  id: "a1",
  kind: "claude_code",
  label: "Claude",
  email: EMAIL,
  plan: "max",
  status: "signed_out",
  ownerId: "u-walter",
  ownerName: "Walter",
  mine: true,
  usedBy: [],
  usage: null,
  provider: null,
  keyHint: null,
  machineId: "office",
  computer: "Office",
  ...over,
});
const computer = (machineId: string, name: string): AiAccounts["computers"][number] => ({
  machineId,
  name,
  online: true,
  mine: true,
  canAdd: true,
  keys: true,
  brains: { claude_code: true, codex: true },
});

/** My two computers, the laptop first, with these logins on them. */
const withLogins =
  (accounts: Account[], brain?: AgentBrain) =>
  (api: ApiClient): void => {
    const fake = fakeMachinesOf.get(api);
    fake?.pair({ id: "laptop", name: "Laptop" });
    fake?.pair({ id: "office", name: "Office" });
    fake?.setAiAccounts({ accounts, computers: [computer("laptop", "Laptop"), computer("office", "Office")] });
    if (brain) api.agents.brain = async () => brain;
  };

/** The seeded team with Atlas mine or a teammate's. */
function team(atlasMine: boolean) {
  const state = withRightHand(seedState());
  for (const a of state.agents) a.ownerUserId = atlasMine && a.id === ATLAS_ID ? "u-walter" : "u-joao";
  return state;
}

test("Sign in again opens Connect an AI on that login's plan, for my agent or the right hand that thinks with it, else on its own", async () => {
  const used = { usedBy: ["Atlas"], usedByIds: [ATLAS_ID] };
  for (const [account, atlasMine, button, ask] of [
    [login(used), true, "Sign in again", { plan: "claude", again: "a1", email: EMAIL, agentId: ATLAS_ID }],
    [login(used), false, "Sign in again", { plan: "claude", again: "a1", email: EMAIL }],
    [
      login({ usedBy: ["Lodi"], usedByIds: [LODI_ID] }),
      false,
      "Sign in again",
      { plan: "claude", again: "a1", email: EMAIL, agentId: LODI_ID },
    ],
    [login({ kind: "codex", email: null }), true, "Sign in again", { plan: "chatgpt", again: "a1" }],
    [login({ provider: "zai", email: null }), true, "Replace the key", { plan: "zai", again: "a1" }],
  ] as const) {
    await show(<AiAccountScreen accountId="a1" />, { state: team(atlasMine), server: withLogins([account]) });
    await press(button);
    const [href, ...more] = phone.opened as string[];
    expect(more).toEqual([]);
    const [path, query] = String(href).split("?");
    expect(path).toBe("/connect-ai");
    expect(Object.fromEntries(new URLSearchParams(query))).toEqual(ask);
  }
});

test("Connect an AI signs that very login in, where it lives, though another of that plan is free", async () => {
  const accounts = [login({ id: "free", status: "active", machineId: "laptop" }), login()];
  for (const agent of [false, true]) {
    const state = team(agent);
    const brain = fakeAgentBrain(ATLAS_ID, {
      computer: { machineId: "office", name: "Office", online: true },
      accounts: accounts.map((a) => ({ ...a, shared: true })),
    });
    await show(<ConnectAiStart />, {
      state,
      params: { plan: "claude", again: "a1", email: EMAIL, ...(agent ? { agentId: ATLAS_ID } : {}) },
      server: withLogins(accounts, brain),
    });
    expect(words()).toStartWith("Your Claude plan");
    await press("Sign in with Claude");
    expect(asked(state, "machines.beginAccountLogin")).toEqual([
      [ORG_ID, "office", "claude_code", { accountId: "a1", email: EMAIL }],
    ]);
  }
});

test("an account is renamed on a screen of its own: the keyboard waits for a tap, Save for a new name", async () => {
  // A server from before the accounts' own pages sends no `hub`: there the row's tap is the menu.
  const older = (api: ApiClient) => {
    withLogins([login({ id: "a2" })])(api);
    const { aiAccounts } = api.machines;
    api.machines.aiAccounts = async (...args) => ({ ...(await aiAccounts(...args)), hub: undefined });
  };
  for (const [screen, server, menu, accountId] of [
    [<AiAccountScreen key="page" accountId="a1" />, withLogins([login()]), "Options", "a1"],
    [<AiAccountsScreen key="list" />, older, EMAIL, "a2"],
  ] as const) {
    await show(screen, { server });
    await press(menu);
    await press("Rename");
    expect(phone.opened).toEqual([{ pathname: "/ai-account-rename", params: { machineId: "office", accountId } }]);
  }
  const state = seedState();
  await show(<RenameAiAccountScreen machineId="office" accountId="a1" />, { state, server: withLogins([login()]) });
  expect(document.activeElement === field("Name")).toBe(false);
  expect(controls()).toEqual(["Save (off)"]);
  await type("Name", "  Ana's   Claude ");
  await press("Save");
  expect(asked(state, "machines.renameAccount")).toEqual([[ORG_ID, "office", "a1", "Ana's Claude"]]);
  expect(phone.back).toBe(1);
});

const KEY: Credential = {
  id: "k1",
  provider: "anthropic",
  label: "Team key",
  keyHint: "7f2a",
  createdAt: "2026-10-01T00:00:00.000Z",
  revokedAt: null,
};

test("a new key replaces the old one in a sheet: hidden as it is typed, sent once, the sheet gone once it is saved", async () => {
  const state = seedState();
  state.credentials = [{ ...KEY }];
  let saved = () => {};
  const sent: unknown[] = [];
  await show(<AiAccountsScreen />, {
    state,
    server: (api) => {
      const rotate = api.agents.rotateCredential;
      api.agents.rotateCredential = async (...args) => {
        sent.push(args);
        const done = await rotate(...args);
        await new Promise<void>((resolve) => {
          saved = resolve;
        });
        return done;
      };
    },
  });
  await press(/^Team key/);
  await press("Replace the key");
  expect(field("Replace Team key").type).toBe("password");
  await type("Replace Team key", "short");
  expect(controls()).toEqual(["Save key (off)"]);
  await type("Replace Team key", " fake-key-for-tests ");
  await press("Save key");
  expect(controls()).toEqual(["Save key (off)"]);
  expect(sent).toEqual([[ORG_ID, "k1", { apiKey: "fake-key-for-tests" }]]);
  saved();
  await until(() => expect(document.querySelectorAll("[role=dialog]")).toHaveLength(0));
});

test("while the workspace is on hold no key is added or replaced, only taken away", async () => {
  const state = seedState();
  state.credentials = [{ ...KEY }];
  const org = state.me?.organizations[0];
  if (org) org.standing = { state: "hold", reason: "payment" };
  await show(<AiAccountsScreen />, {
    state,
    server: (api) => fakeMachinesOf.get(api)?.setSetup({ state: "ready" }),
  });
  expect(words()).not.toContain("Add key");
  await press(/^Team key/);
  expect(controls()).toEqual(["Make default", "Delete"]);
});
