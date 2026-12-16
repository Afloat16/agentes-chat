import { expect, test } from "bun:test";
import { createVoiceService, type MediaInput, VoiceServiceError } from "../src/voice-service";

/** The voice service's HTTP client: joins of either media, and media steps that are never sent twice. */

function service(answer: (path: string) => Response) {
  const asked: string[] = [];
  const voice = createVoiceService({
    url: "http://voice.example.com/",
    token: "voice-test-token",
    fetch: (async (url: string | URL | Request) => {
      const path = new URL(String(url)).pathname;
      asked.push(path);
      return answer(path);
    }) as typeof fetch,
  });
  if (!voice) throw new Error("no service");
  return { voice, asked };
}

const person = {
  identity: "u:abc",
  name: "Ann",
  kind: "person" as const,
  publish: { audio: true, video: true, screen: true },
};
const step = (request: MediaInput["request"]): MediaInput => ({
  identity: "u:abc",
  name: "Ann",
  publish: { audio: true, video: true, screen: true },
  request,
});

test("a join with no kind is a media room's; an sfu join keeps its ICE servers", async () => {
  const room = service(() =>
    Response.json({ url: "wss://media.example.com", token: "t", expiresAt: "2026-12-15T00:00:00Z" }),
  );
  expect(await room.voice.token("o", "c", person)).toEqual({
    kind: "room",
    url: "wss://media.example.com",
    token: "t",
    expiresAt: "2026-12-15T00:00:00Z",
  });
  const iceServers = [{ urls: ["turns:turn.example.com:443?transport=tcp"], username: "u", credential: "p" }];
  const sfu = service(() => Response.json({ kind: "sfu", iceServers, expiresAt: "2026-12-15T00:00:00Z" }));
  expect(await sfu.voice.token("o", "c", person)).toEqual({
    kind: "sfu",
    iceServers,
    expiresAt: "2026-12-15T00:00:00Z",
  });
});

test("a step whose lost answer can't be replayed is sent once; a heartbeat is retried", async () => {
  const down = service(() => new Response("down", { status: 503 }));
  await expect(down.voice.media("o", "c", step({ op: "open" }))).rejects.toBeInstanceOf(VoiceServiceError);
  expect(down.asked).toEqual(["/v1/calls/c/media"]);
  await expect(
    down.voice.media("o", "c", step({ op: "state", sessionId: "s", mic: true, camera: false, screen: false })),
  ).rejects.toMatchObject({ status: 503 });
  expect(down.asked).toHaveLength(3);
});
