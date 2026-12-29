import { expect, test } from "bun:test";
import { asked, ENG_ID, ORG_ID, on, press, pressable, seedState, show, words } from "../render";
import { message } from "./fixtures";

const { ChatScreen } = await import("../../src/features/chat/ChatScreen");

/** Every agent answers only João, and the channel's last message is mine. */
const silent = (body = "Has anyone seen the report?") => {
  const state = seedState();
  for (const a of state.agents) {
    a.audience = { mode: "owner", userIds: [] };
    a.ownerUserId = "u-joao";
    a.canTalk = false;
  }
  state.messages = [
    message({
      id: "m-mine",
      channelId: ENG_ID,
      author: { type: "person", id: "u-walter" },
      body,
      mentionedAgentIds: [],
    }),
  ];
  return state;
};

test("where no agent answers me, my last message says whom they answer and asks him", async () => {
  const state = silent();
  await show(<ChatScreen channelId={ENG_ID} />, { state });
  expect(words()).toMatch(/answers? only João for now\./);
  await press("Ask João");
  expect(asked(state, "notifications.askToTalk").at(-1)).toEqual([
    ORG_ID,
    { messageId: "m-mine", agentId: expect.any(String) },
  ]);
  expect(words()).toContain("Asked João.");
  expect(pressable("Ask João")).toBeNull();
});

test("a message for a person says nothing", async () => {
  const state = silent();
  const joao = state.members.find((m) => m.userId === "u-joao");
  if (state.messages[0]) state.messages[0].body = `@${joao?.handle} have you seen the report?`;
  await show(<ChatScreen channelId={ENG_ID} />, { state });
  expect(on().queryAllByRole("textbox").length).toBe(1);
  expect(words()).not.toContain("for now.");
});

test("where the agents wait for a mention, a message that names nobody says nothing", async () => {
  const state = silent();
  for (const a of state.agents) state.autoReply[`${a.id}:${ENG_ID}`] = false;
  await show(<ChatScreen channelId={ENG_ID} />, { state });
  expect(on().queryAllByRole("textbox").length).toBe(1);
  expect(words()).not.toContain("for now.");
});
