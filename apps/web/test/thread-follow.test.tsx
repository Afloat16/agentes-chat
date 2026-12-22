import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@agenteschat/ui/testing/dom";

setupDom();

import type { CodingTask, Message } from "@agenteschat/client";
import { act, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { ADA_ID, createFakeApi, ENG_ID, ORG_ID, seedState } from "./fake-api";
import { click, press } from "./new-agent-flow";
import { renderApp, screen, settle } from "./render";

/** Following a thread on the web: the thread header's bell, a coding session's menu and the root's right click. */

afterEach(() => cleanup());

const withThread = async () => {
  const state = seedState();
  const reply: Message = {
    id: "m-reply",
    channelId: ENG_ID,
    threadId: "m-1",
    author: { type: "agent", id: ADA_ID },
    body: "Achei o problema no refresh.",
    mentionedAgentIds: [],
    agentRunId: null,
    createdAt: new Date().toISOString(),
  };
  state.messages.push(reply);
  const api = createFakeApi(state);
  await (api.threads as never as { openByReply: (org: string, root: string, at: string) => Promise<void> }).openByReply(
    ORG_ID,
    "m-1",
    new Date().toISOString(),
  );
  return { state, api };
};
const rootOf = () =>
  [...document.querySelectorAll<HTMLElement>("article[data-message-id]")].find(
    (a) => a.dataset.messageId === "m-1",
  ) as HTMLElement;
const rightClick = async (el: HTMLElement) => {
  await act(async () => fireEvent.contextMenu(el, { clientX: 40, clientY: 60 }));
  await settle(2);
  return screen().getByRole("menu", { name: "Ações" });
};
const calls = (state: ReturnType<typeof seedState>) =>
  state.calls.filter((c) => c.method.startsWith("threadFollows.")).map((c) => [c.method, c.args[1]]);

test("a thread's root offers Seguir thread on its right click, then Deixar de seguir thread", async () => {
  const { state, api } = await withThread();
  await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api });
  await settle(8);

  const menu = await rightClick(rootOf());
  const names = within(menu)
    .getAllByRole("menuitem")
    .map((i) => i.getAttribute("aria-label") ?? i.textContent);
  // Beside Responder: both are about its thread.
  expect(names.slice(names.indexOf("Responder"), names.indexOf("Responder") + 2)).toEqual([
    "Responder",
    "Seguir thread",
  ]);
  await act(async () => fireEvent.click(within(menu).getByRole("menuitem", { name: "Seguir thread" })));
  await settle(4);
  expect(calls(state)).toEqual([["threadFollows.follow", "m-1"]]);
  expect(screen().getByText("Agora você segue esta thread")).toBeTruthy();

  const again = await rightClick(rootOf());
  await act(async () => fireEvent.click(within(again).getByRole("menuitem", { name: "Deixar de seguir thread" })));
  await settle(4);
  expect(calls(state)).toEqual([
    ["threadFollows.follow", "m-1"],
    ["threadFollows.unfollow", "m-1"],
  ]);
});

test("a message with no thread under it has no follow item", async () => {
  await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api: createFakeApi(seedState()) });
  await settle(8);
  const menu = await rightClick(rootOf());
  expect(within(menu).queryByRole("menuitem", { name: /seguir thread/i })).toBeNull();
});

test("the thread's header has a bell, pushed in while I follow it", async () => {
  const { state, api } = await withThread();
  await renderApp(`/org/${ORG_ID}/threads/m-1`, { api });
  // Its link opens it beside its channel: the thread is the panel.
  const panel = await waitFor(() => screen().getByRole("complementary", { name: "Thread" }));
  await settle(4);

  const bell = within(panel).getByRole("button", { name: "Seguir thread" });
  expect(bell.getAttribute("aria-pressed")).toBe("false");
  expect(bell.getAttribute("title")).toBe("Seguir thread");
  // An icon alone: no words beside it.
  expect(bell.textContent?.trim()).toBe("");
  await act(async () => fireEvent.click(bell));
  await settle(4);
  expect(calls(state)).toEqual([["threadFollows.follow", "m-1"]]);
  const on = within(panel).getByRole("button", { name: "Seguir thread" });
  expect(on.getAttribute("aria-pressed")).toBe("true");
  expect(on.getAttribute("title")).toBe("Deixar de seguir thread");

  await act(async () => fireEvent.click(on));
  await settle(4);
  expect(calls(state).at(-1)).toEqual(["threadFollows.unfollow", "m-1"]);
  expect(within(panel).getByRole("button", { name: "Seguir thread" }).getAttribute("aria-pressed")).toBe("false");
});

test("a coding session's thread is followed and unfollowed from its bar's menu", async () => {
  const { state, api } = await withThread();
  const root = state.messages.find((m) => m.id === "m-1") as Message;
  // An agent's message that started a coding task: its thread is the session's.
  root.author = { type: "agent", id: ADA_ID };
  root.meta = { codingTask: { id: "ct1" } };
  api.code.task = async () =>
    ({
      id: "ct1",
      threadId: "m-1",
      provider: "t3",
      title: "Corrigir o total do carrinho",
      project: "acme/shop",
      state: "working",
      text: null,
      url: null,
      prUrl: null,
      prState: null,
      ci: null,
      canControl: true,
      updatedAt: new Date().toISOString(),
    }) satisfies CodingTask;
  await renderApp(`/org/${ORG_ID}/c/${ENG_ID}?thread=m-1`, { api });
  await settle(10);
  const panel = within(screen().getByRole("complementary", { name: "Thread" }));
  // The bar has no bell here, so the menu is the only way.
  expect(panel.queryAllByRole("button", { name: "Seguir thread" }).length).toBe(0);
  const choose = async (name: string) => {
    await press(panel.getByRole("button", { name: "Mais ações da thread" }), "Enter");
    await settle(4);
    await click(within(screen().getByRole("menu")).getByRole("menuitem", { name }));
    await settle(6);
  };

  await choose("Seguir thread");
  expect(calls(state)).toEqual([["threadFollows.follow", "m-1"]]);
  await choose("Deixar de seguir thread");
  expect(calls(state)).toEqual([
    ["threadFollows.follow", "m-1"],
    ["threadFollows.unfollow", "m-1"],
  ]);
});
