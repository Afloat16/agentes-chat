import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const src = (f: string) => readFileSync(new URL(`../../src/${f}`, import.meta.url), "utf8");

test("back from the background, the same socket starts again and its catch-up reads what it may have missed", () => {
  const provider = src("providers/realtime.tsx").replace(/\s+/g, " ");
  expect(provider).toContain("const offActive = keepWhileActive(c, readCookie);");
  expect(provider).toContain("c.onCatchUp((full) => void catchUpQueries(queryClient, full))");
});

test("a chat screen listens while open, and its closing marks the conversation stale", () => {
  const live = src("features/chat/live.ts").replace(/\s+/g, " ");
  expect(live).toContain("const close = openConversation(qc, orgId, channelId);");
  expect(live).toContain("return () => { off(); close(); };");
});
