import { describe, expect, mock, test } from "bun:test";

const sent: { url: string; method: string; body: unknown }[] = [];
mock.module("../../src/lib/auth", () => ({
  authedFetch: async (url: string, init: RequestInit = {}) => {
    sent.push({ url, method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : null });
    return new Response(JSON.stringify({ id: "call-1", participants: [] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  },
}));
mock.module("../../src/lib/server", () => ({ serverUrl: () => "https://app.example.com" }));

const { callsApiOf } = await import("../../src/features/calls/api");

describe("the phone's calls", () => {
  test("Invite works with the shared client, whose own calls are named otherwise: an agent and a person", async () => {
    // The shared client's calls: `inviteAgent`, no `addAgent`, `invitePerson`, no `setAgentVoice`.
    const shared = { calls: { inviteAgent: async () => ({}), voicePreviewUrl: () => "" } } as never;
    const calls = callsApiOf(shared);
    await calls.addAgent("o1", "call-1", "agent-1");
    await calls.invitePerson("o1", "call-1", "u-ana");
    expect(sent.map((s) => [s.method, s.url, s.body])).toEqual([
      ["POST", "https://app.example.com/api/app/organizations/o1/calls/call-1/agents", { agentId: "agent-1" }],
      ["POST", "https://app.example.com/api/app/organizations/o1/calls/call-1/people", { userId: "u-ana" }],
    ]);
    expect(calls.previewUrl("o1", "v1", "en")).toBe(
      "https://app.example.com/api/app/organizations/o1/voices/v1/preview?lang=en",
    );
  });
});
