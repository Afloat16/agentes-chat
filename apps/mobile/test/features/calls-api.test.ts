import { expect, mock, test } from "bun:test";

mock.module("@/lib/auth", () => ({ authedFetch: async () => new Response("{}") }));
mock.module("@/lib/server", () => ({ serverUrl: () => "https://chat.example.com" }));

const { callsApiOf } = await import("../../src/features/calls/api");

test("the phone's calls keep their own names even where the shared client has calls of its own", () => {
  // The shared client's calls say `inviteAgent` and `voicePreviewUrl`: taking them in place of the phone's broke
  // inviting an agent and the voice picker.
  const shared = { calls: { inviteAgent: async () => ({}), voicePreviewUrl: () => "" } };
  const calls = callsApiOf(shared as never);
  for (const name of ["addAgent", "previewUrl", "setAgentVoice", "quietAgent", "removePerson"] as const)
    expect(typeof calls[name]).toBe("function");
  expect(calls.previewUrl("o", "v", "en")).toBe(
    "https://chat.example.com/api/app/organizations/o/voices/v/preview?lang=en",
  );
  // A fake client with the phone's own names (the picture worlds) still stands in.
  const fake = { calls: { addAgent: async () => ({}) } };
  expect(callsApiOf(fake as never)).toBe(fake.calls as never);
});
