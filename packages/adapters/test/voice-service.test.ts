import { expect, test } from "bun:test";
import { createVoiceService } from "../src/voice-service";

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
