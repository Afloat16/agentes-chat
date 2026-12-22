import { expect, test } from "bun:test";
import type { AgentGroup, Machine, TeamAgentDraft } from "@agenteschat/client";
import { type ComponentType, useState } from "react";
import { ADA_ID, ENG_ID, phone, press, seedState, show, swipeBack, type } from "../render";

const { AgentEditScreen } = await import("../../src/features/agents/AgentEditScreen");
const { AgentEditorsScreen } = await import("../../src/features/agents/AgentEditorsScreen");
const { NewMissionScreen } = await import("../../src/features/chat/NewMissionScreen");
const { RenameConnectionScreen } = await import("../../src/features/connectors/ConnectionScreen");
const { NewIssueForm } = await import("../../src/features/issues/NewIssueForm");
const { AccountPage } = await import("../../src/features/me/AccountPage");
const { RenameMachineScreen } = await import("../../src/features/settings/MachineScreen");
const { openTeamAdjust, TeamAdjustScreen } = await import("../../src/features/right-hand/TeamAdjustScreen");
const { StorageScreen } = await import("../../src/features/settings/StorageScreen");
const { SectorScreen } = await import("../../src/features/team/SectorScreen");
const { VaultNewScreen } = await import("../../src/features/vault/VaultNewScreen");

const group = { id: "g1", name: "Support", agentIds: [ADA_ID], position: 0, leadUserId: null, backupUserId: null };
const machine = { id: "m1", name: "Studio", kind: "own", agents: [] };

const draft = {
  handle: "nina",
  name: "Nina",
  role: "Support",
  line: "",
  channel: "",
  instructions: "",
  firstTask: null,
};
const TeamAdjust = () => {
  useState(() => openTeamAdjust({ channelId: ENG_ID, messageId: "m1", agent: draft as unknown as TeamAgentDraft }));
  return <TeamAdjustScreen />;
};

const open = async (Screen: ComponentType) => {
  const state = seedState();
  state.agentGroups = [group as unknown as AgentGroup];
  await show(<Screen />, {
    state,
    server: (api) => {
      const own = machine as unknown as Machine;
      api.machines = { ...api.machines, list: async () => [own], rename: async () => own };
      api.vault = { ...api.vault, create: async () => ({ id: "v1" }) } as unknown as NonNullable<typeof api.vault>;
    },
  });
};

const pick = async (person: string) => {
  await press(/Also some people or roles/);
  await press(person);
};

const fillLogin = async () => {
  await type("Website", "example.com");
  await type("Password", "correct horse");
};

/** Each form, what a person changes on it, and Save's name when saving leaves it. */
const FORMS: [string, ComponentType, () => Promise<void>, string?][] = [
  ["an agent", () => <AgentEditScreen id={ADA_ID} />, () => type("Name", "Grace"), "Save"],
  ["who edits it", () => <AgentEditorsScreen agentId={ADA_ID} />, () => pick("Walter"), "Save"],
  ["my account", AccountPage, () => type("Your @", "grace"), "OK"],
  ["a computer's name", () => <RenameMachineScreen machineId="m1" />, () => type("Computer name", "Grace"), "Save"],
  ["a department's name", () => <SectorScreen id="g1" />, () => type("Name", "Grace")],
  ["a connection's name", () => <RenameConnectionScreen id="conn-gh" />, () => type("Name", "Code"), "Save"],
  ["a new mission", () => <NewMissionScreen channelId={ENG_ID} threadId={null} />, () => type(/get done/, "Ship it")],
  ["an agent of a team not made yet", TeamAdjust, () => type("Name", "Grace")],
  ["a Vault item", () => <VaultNewScreen scope="personal" />, () => fillLogin(), "Save"],
  ["a new task", NewIssueForm, () => type("Title", "Ship it"), "Create"],
  ["the files' own bucket", StorageScreen, () => press("Your own storage").then(() => type("Bucket", "files"))],
];

test.each(FORMS)(
  "%s: going back with a change not saved asks, and only Discard drops it",
  async (_, Screen, change) => {
    await open(Screen);
    await change();
    await swipeBack();
    expect(phone.back).toBe(0);
    await press("Keep editing");
    expect(phone.back).toBe(0);
    await swipeBack();
    await press("Discard");
    expect(phone.back).toBe(1);
  },
);

test.each(FORMS)("%s: with nothing changed, back asks nothing", async (_, Screen) => {
  await open(Screen);
  await swipeBack();
  expect(phone.back).toBe(1);
});

test.each(FORMS.filter((form) => form[3]))("%s: saved, it leaves and asks nothing", async (_, Screen, change, save) => {
  await open(Screen);
  await change();
  await press(save as string);
  expect(phone.back + phone.opened.length).toBe(1);
});

test("the files' own bucket: turned on, there is nothing left to discard", async () => {
  await open(StorageScreen);
  await press("Your own storage");
  await type("Endpoint", "https://files.example.com");
  await type("Region", "auto");
  await type("Bucket", "files");
  await type("Access key", "made-up-key");
  await type("Secret", "made-up-secret");
  await press("Test connection");
  await press("Activate");
  await swipeBack();
  expect(phone.back).toBe(1);
});

test("a department deleted leaves without asking about the name typed on it", async () => {
  await open(() => <SectorScreen id="g1" />);
  await type("Name", "Grace");
  await press("Delete department");
  await press(/Delete/);
  expect(phone.back).toBe(1);
});
