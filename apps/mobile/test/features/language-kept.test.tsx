import { afterAll, expect, test } from "bun:test";
import { keys, type Me } from "@agenteschat/client";
import { saved, seedState, show, words } from "../render";

const { ChatsScreen } = await import("../../src/features/chats/ChatsScreen");
const { rememberLocale, setLocale } = await import("../../src/providers/i18n");
afterAll(() => {
  rememberLocale("auto", false);
  setLocale("en");
});

test("a language picked on another device shows as the app opens, over the one this phone kept", async () => {
  const state = seedState();
  const { client } = await show(<ChatsScreen />, { state });
  expect(words()).toContain("Unread");
  // A minute later, away from the phone.
  client.setQueryData<Me | null>(keys.me, (me) => me, { updatedAt: Date.now() - 60_000 });
  await saved(client);
  if (state.me) state.me.user = { ...state.me.user, locale: "pt-BR", localeAuto: false };
  await show(<ChatsScreen />, { state, kept: true });
  expect(words()).toContain("Não lidas");
});
