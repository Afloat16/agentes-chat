import { expect, test } from "bun:test";
import {
  type AgentGroup,
  type Machine,
  type TeamAgentDraft,
  useSkills,
  type VaultItemDetail,
} from "@agenteschat/client";
import { type ComponentType, useState } from "react";
import { ADA_ID, ENG_ID, ORG_ID, phone, press, seedState, show, swipeBack, type } from "../render";

const { AgentEditScreen } = await import("../../src/features/agents/AgentEditScreen");
const { AgentEditorsScreen } = await import("../../src/features/agents/AgentEditorsScreen");
const { NewMissionScreen } = await import("../../src/features/chat/NewMissionScreen");
const { RenameConnectionScreen } = await import("../../src/features/connectors/ConnectionScreen");
const { NewIssueForm } = await import("../../src/features/issues/NewIssueForm");
const { AccountPage } = await import("../../src/features/me/AccountPage");
const { RenameMachineScreen } = await import("../../src/features/settings/MachineScreen");
const { openTeamAdjust, TeamAdjustScreen } = await import("../../src/features/right-hand/TeamAdjustScreen");
const { SkillScreen } = await import("../../src/features/settings/SkillsScreen");
const { StorageScreen } = await import("../../src/features/settings/StorageScreen");
const { SectorScreen } = await import("../../src/features/team/SectorScreen");
const { VaultAccessScreen } = await import("../../src/features/vault/VaultAccessScreen");
const { VaultEnvScreen } = await import("../../src/features/vault/VaultEnvScreen");
const { VaultItemScreen } = await import("../../src/features/vault/VaultItemScreen");
const { VaultNewScreen } = await import("../../src/features/vault/VaultNewScreen");

const group = { id: "g1", name: "Support", agentIds: [ADA_ID], position: 0, leadUserId: null, backupUserId: null };
const machine = { id: "m1", name: "Studio", kind: "own", agents: [] };
const login = {
  id: "v1",
  kind: "login",
  scope: "personal",
  title: "Billing",
  description: "",
  website: "https://example.com",
  match: "exact",
  username: "ada",
  hasSecret: true,
  connectionId: null,
  access: { everyone: false, roleIds: [], userIds: [], allAgents: false, agentIds: [] },
  updatedAt: "2026-01-05T12:00:00.000Z",
  uses: [],
  can: { edit: true, delete: true },
} as unknown as VaultItemDetail;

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
const ReportSkill = () => {
  const report = useSkills(ORG_ID).data?.find((skill) => skill.source === "manual");
  return report ? <SkillScreen id={report.id} /> : null;
};

const open = async (Screen: ComponentType) => {
  const state = seedState();
  state.agentGroups = [group as unknown as AgentGroup];
  return show(<Screen />, {
    state,
    server: (api) => {
      const own = machine as unknown as Machine;
      api.machines = { ...api.machines, list: async () => [own], rename: async () => own };
      api.vault = {
        overview: async () => ({ items: [login], connections: [], sources: [], canManageTeam: true }),
        item: async () => login,
        create: async () => login,
        update: async () => login,
        remove: async () => {},
      } as unknown as NonNullable<typeof api.vault>;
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
  ["a new Vault item", () => <VaultNewScreen scope="personal" />, () => fillLogin(), "Save"],
  ["a Vault item", () => <VaultItemScreen id="v1" />, () => type("Name", "Invoices")],
  ["who uses a Vault item", () => <VaultAccessScreen itemId="v1" />, () => press("Ada"), "Save"],
  ["a .env pasted for the Vault", () => <VaultEnvScreen scope="personal" />, () => type(/paste/, "API_KEY=made-up")],
  ["a skill's text", ReportSkill, () => press("Edit").then(() => type("Text", "Only what changed."))],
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

test("a Vault item deleted leaves without asking about the name typed on it", async () => {
  await open(() => <VaultItemScreen id="v1" />);
  await type("Name", "Invoices");
  await press("Delete");
  await press(/Delete/);
  expect(phone.back).toBe(1);
});
