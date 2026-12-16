import { expect, test } from "bun:test";
import { createVoiceService } from "../src/voice-service";

const ORG = "0193a3a0-0000-7000-8000-000000000001";

test("the voice list and a voice's sample are asked for the workspace: each may have its own voices", async () => {
  const seen: { url: string; org: string | null }[] = [];
  const voice = createVoiceService({
    url: "http://voice.example.com:7890/",
    token: "voice-service-test-token-".padEnd(48, "v"),
    fetch: (async (url: string, init: RequestInit) => {
      seen.push({ url, org: new Headers(init.headers).get("x-agentes-org") });
      return url.endsWith("/v1/voices")
        ? Response.json([{ id: "v1", word: "clear" }])
        : new Response(new Uint8Array([1, 2]), { headers: { "content-type": "audio/wav" } });
    }) as unknown as typeof fetch,
  });
  if (!voice) throw new Error("no voice service");
  expect(await voice.voices(ORG)).toEqual([{ id: "v1", word: "clear" }]);
  expect((await voice.preview(ORG, "v1", "pt"))?.contentType).toBe("audio/wav");
  expect(seen).toEqual([
    { url: "http://voice.example.com:7890/v1/voices", org: ORG },
    { url: "http://voice.example.com:7890/v1/voices/v1/preview?lang=pt", org: ORG },
  ]);
});

const CALL = "0193eeee-0000-7000-8000-000000000002";

function serviceAnswering(status: number, body?: unknown) {
  return createVoiceService({
    url: "https://voice.example.com/",
    token: "test-token-not-real",
    fetch: (async () =>
      new Response(body === undefined ? null : JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch,
  });
}

test("people: the room's count; no room is nobody; anything unclear is null, never 0", async () => {
  expect(await serviceAnswering(200, { people: 2 })?.people("org", CALL)).toBe(2);
  expect(await serviceAnswering(404, { error: "no such call" })?.people("org", CALL)).toBe(0);
  // An older service with no such route, or one that answers without a count.
  expect(await serviceAnswering(405)?.people("org", CALL)).toBeNull();
  expect(await serviceAnswering(200, {})?.people("org", CALL)).toBeNull();
});
