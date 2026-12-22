import { afterEach, expect, test } from "bun:test";
import { CLI_RELEASES_PROTOCOL, type ServerFrame } from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import { CLI_PINS } from "@agenteschat/providers/cli-pins";
import {
  CANARY_TURNS,
  CLI_RELEASES_EVENT,
  type CliReleaseSettings,
  checkCliReleases,
  createMachineHub,
  effectivePins,
  failureRise,
  isCanaryOrg,
  liveCanaries,
  MACHINE_CONTROL_TOPIC,
  type MachineHub,
  RELEASE_CLIS,
  setCliReleaseState,
} from "../src";
import { type Fixture, setup } from "./fixtures";
import { fakeRunner, pairMachine, RUNNER } from "./machine-fixtures";

/*
 * ADR 0327: the coding CLIs follow their vendors' releases. A new one goes to the canary computers (the named
 * workspaces', or with none named every computer), to every computer after a soak of at least 20 turns with no rise in
 * failures, and is held on a rise with one alert. A computer is never sent a pin older than the code's; its runner
 * never takes one older than the copy it has (`apps/server/test/runner/cli-copies.test.ts`).
 */

let f: Fixture;
const hubs: MachineHub[] = [];
afterEach(async () => {
  for (const hub of hubs.splice(0)) await hub.stop();
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

const HEX = "b".repeat(64);
const CLAUDE = "https://downloads.claude.ai/claude-code-releases";
const NEW = "9.0.0";
const HOUR = 3600_000;
const CANARY_ORG = "0193eeee-0000-4000-8000-000000000001";

const settings = (over: Partial<CliReleaseSettings> = {}): CliReleaseSettings => ({
  on: true,
  channel: "stable",
  canaryOrgs: [CANARY_ORG],
  soakHours: 6,
  ...over,
});

/** The vendors: Claude Code at `NEW`; every other CLI's site down (its read fails and it is left as it was). */
function vendors(routes: Record<string, unknown> = {}) {
  const all: Record<string, unknown> = {
    [`${CLAUDE}/stable`]: NEW,
    [`${CLAUDE}/${NEW}/manifest.json`]: {
      platforms: Object.fromEntries(Object.keys(CLI_PINS.claude.builds).map((p) => [p, { checksum: HEX }])),
    },
    ...routes,
  };
  return (async (input: string | URL) => {
    const body = all[String(input)];
    if (body === undefined) return new Response("down", { status: 503 });
    if (body instanceof Uint8Array) return new Response(body);
    return new Response(typeof body === "string" ? body : JSON.stringify(body));
  }) as unknown as typeof fetch;
}

/** Cursor's site at a version newer than its pin: its installer names it, every build the same bytes. */
function cursorSite() {
  const version = "2099.01.01-abcdef0";
  const bytes = new TextEncoder().encode("cursor build");
  const routes: Record<string, unknown> = {
    "https://cursor.com/install": `https://downloads.cursor.com/lab/${version}/linux/x64/agent-cli-package.tar.gz`,
  };
  for (const where of ["darwin/arm64", "darwin/x64", "linux/x64", "linux/arm64"]) {
    routes[`https://downloads.cursor.com/lab/${version}/${where}/agent-cli-package.tar.gz`] = bytes;
  }
  for (const cpu of ["x64", "arm64"]) {
    routes[`https://downloads.cursor.com/lab/${version}/windows/${cpu}/agent-cli-package.zip`] = bytes;
  }
  return { version, routes };
}

/** The alerts, those for a vendor not read (every CLI's but Claude Code's is down here) apart. */
function recorder() {
  const alerts: string[] = [];
  const unread: string[] = [];
  const capture = (e: unknown) => void (String(e).includes("hasn't been read") ? unread : alerts).push(String(e));
  return { alerts, unread, errors: { capture, flush: async () => true } };
}

async function check(now: number, over: Partial<CliReleaseSettings> = {}, routes: Record<string, unknown> = {}) {
  const r = recorder();
  const out = await checkCliReleases({
    db: f.db,
    pubsub: f.pubsub,
    settings: settings(over),
    fetch: vendors(routes),
    errors: r.errors,
    now: () => now,
  });
  return { ...out, alerts: r.alerts, unread: r.unread };
}

/** Claude Code's vendor at `version`. */
const claudeAt = (version: string) => ({
  [`${CLAUDE}/stable`]: version,
  [`${CLAUDE}/${version}/manifest.json`]: {
    platforms: Object.fromEntries(Object.keys(CLI_PINS.claude.builds).map((p) => [p, { checksum: HEX }])),
  },
});

const release = async (cli = "claude", version = NEW) =>
  (await f.db.select().from(schema.cliReleases).where(eq(schema.cliReleases.version, version))).find(
    (r) => r.cli === cli,
  );

/** `n` ended turns with `cli` at `version`, `failed` of them failed, made at `at`. */
async function turns(version: string, n: number, failed: number, at: number, cli = "claude") {
  for (let i = 0; i < n; i++) {
    await f.db.insert(schema.agentRuns).values({
      orgId: f.org.id,
      agentId: f.agent.id,
      channelId: f.general.id,
      threadRootId: crypto.randomUUID(),
      triggerMessageId: crypto.randomUUID(),
      trigger: "mention",
      hop: 1,
      status: i < failed ? "failed" : "done",
      cli: `${cli} ${version}`,
      createdAt: new Date(at),
    });
  }
}

test("a new vendor release becomes a canary; after the soak with 20 turns and no rise, every computer's", async () => {
  f = await setup();
  const t0 = Date.parse("2026-12-01T00:00:00Z");
  const found = await check(t0);
  expect(found.found).toEqual([`claude ${NEW}`]);
  expect(await release()).toMatchObject({ state: "canary", channel: "stable", confirmedAt: new Date(t0) });

  // Soaked but 19 turns: it waits.
  await turns("2.1.0", 40, 2, t0 + HOUR);
  await turns(NEW, CANARY_TURNS - 1, 1, t0 + HOUR);
  const waiting = await check(t0 + 7 * HOUR);
  expect(waiting.fleet).toEqual([]);
  expect(await release()).toMatchObject({ state: "canary", reason: `${CANARY_TURNS - 1} turns with it so far` });

  // The 20th, still under the soak: waits; past it: every computer's.
  await turns(NEW, 1, 0, t0 + 2 * HOUR);
  expect((await check(t0 + 5 * HOUR)).fleet).toEqual([]);
  const promoted = await check(t0 + 7 * HOUR);
  expect(promoted.fleet).toEqual([`claude ${NEW}`]);
  expect(promoted.alerts).toEqual([]);
  expect(await release()).toMatchObject({ state: "fleet", stateAt: new Date(t0 + 7 * HOUR) });
  // Read again an hour later: nothing new, nothing found twice.
  expect((await check(t0 + 8 * HOUR)).found).toEqual([]);
});

test("a rise in failed turns holds it, with one alert; a held release never reaches every computer", async () => {
  f = await setup();
  const t0 = Date.parse("2026-12-01T00:00:00Z");
  await check(t0);
  await turns("2.1.0", 40, 2, t0 + HOUR);
  await turns(NEW, CANARY_TURNS, 8, t0 + HOUR);
  const held = await check(t0 + 2 * HOUR);
  expect(held.held).toEqual([`claude ${NEW}`]);
  expect(held.alerts).toHaveLength(1);
  expect(held.alerts[0]).toContain("8 of 20 turns with it failed");
  expect(await release()).toMatchObject({ state: "held" });
  const later = await check(t0 + 100 * HOUR);
  expect(later.alerts).toEqual([]);
  expect(later.fleet).toEqual([]);
});

test("still unproven after two days: one alert, and it keeps waiting", async () => {
  f = await setup();
  const t0 = Date.parse("2026-12-01T00:00:00Z");
  await check(t0);
  expect((await check(t0 + 47 * HOUR)).alerts).toEqual([]);
  const late = await check(t0 + 49 * HOUR);
  expect(late.alerts).toHaveLength(1);
  expect(late.alerts[0]).toContain("on the canary computers for two days and isn't proven yet");
  expect((await check(t0 + 50 * HOUR)).alerts).toEqual([]);
  expect(await release()).toMatchObject({ state: "canary" });
});

test("a canary the code's pin caught up with is not judged: no alert after two days", async () => {
  f = await setup();
  const t0 = Date.parse("2026-12-01T00:00:00Z");
  const pin = CLI_PINS.claude;
  await f.db.insert(schema.cliReleases).values({
    cli: "claude",
    version: pin.version,
    channel: "stable",
    builds: pin.builds as Record<string, unknown>,
    foundAt: new Date(t0),
    state: "canary",
    stateAt: new Date(t0),
    confirmedAt: new Date(t0),
  });
  const late = await check(t0 + 49 * HOUR, {}, { [`${CLAUDE}/stable`]: undefined });
  expect(late.alerts).toEqual([]);
  expect(await release("claude", pin.version)).toMatchObject({ state: "canary", alertedAt: null, reason: null });
});

test("no canary workspaces: every computer is a canary, and age alone never promotes", async () => {
  f = await setup();
  const none = { canaryOrgs: [] };
  expect(isCanaryOrg(settings(none), f.org.id)).toBe(true);
  expect(isCanaryOrg(settings(), f.org.id)).toBe(false);
  const t0 = Date.parse("2026-12-01T00:00:00Z");
  await check(t0, none);
  const rows = await f.db.select().from(schema.cliReleases);
  expect(effectivePins(rows, f.org.id, settings(none)).pins.claude.version).toBe(NEW);
  // Soaked long ago, no turn with it: it stays a canary.
  expect((await check(t0 + 30 * HOUR, none)).fleet).toEqual([]);
  expect(await release()).toMatchObject({ state: "canary" });
  // This server's own turns prove it.
  await turns("2.1.0", 40, 2, t0 + 31 * HOUR);
  await turns(NEW, CANARY_TURNS, 1, t0 + 31 * HOUR);
  expect((await check(t0 + 32 * HOUR, none)).fleet).toEqual([`claude ${NEW}`]);
});

test("a release that reached every computer and then fails more: one alert, and computers keep it", async () => {
  f = await setup();
  const t0 = Date.parse("2026-12-01T00:00:00Z");
  await check(t0);
  await turns("2.1.0", 40, 2, t0 + HOUR);
  await turns(NEW, CANARY_TURNS, 1, t0 + HOUR);
  expect((await check(t0 + 7 * HOUR)).fleet).toEqual([`claude ${NEW}`]);
  await turns("2.1.0", 40, 2, t0 + 8 * HOUR);
  await turns(NEW, CANARY_TURNS, 10, t0 + 8 * HOUR);
  const rise = await check(t0 + 9 * HOUR);
  expect(rise.alerts).toHaveLength(1);
  expect(rise.alerts[0]).toContain("went to every computer and fails more often since");
  expect(await release()).toMatchObject({ state: "fleet" });
  expect((await check(t0 + 10 * HOUR)).alerts).toEqual([]);
});

test("a canary a newer confirmed release took over leaves the canary state", async () => {
  f = await setup();
  const t0 = Date.parse("2026-12-01T00:00:00Z");
  await check(t0);
  const newer = "9.0.1";
  await check(
    t0 + HOUR,
    {},
    {
      [`${CLAUDE}/stable`]: newer,
      [`${CLAUDE}/${newer}/manifest.json`]: {
        platforms: Object.fromEntries(Object.keys(CLI_PINS.claude.builds).map((p) => [p, { checksum: HEX }])),
      },
    },
  );
  expect(await release()).toMatchObject({ state: "replaced" });
  const rows = await f.db.select().from(schema.cliReleases);
  expect(liveCanaries(rows).map((r) => r.version)).toEqual([newer]);
  expect(effectivePins(rows, CANARY_ORG, settings()).pins.claude.version).toBe(newer);
});

test("a vendor not read for two days: one alert per CLI, again two days later, and none once it reads again", async () => {
  f = await setup();
  const t0 = Date.parse("2026-12-01T00:00:00Z");
  const down = { [`${CLAUDE}/stable`]: undefined };
  await check(t0, {}, down);
  expect((await check(t0 + 47 * HOUR, {}, down)).unread).toEqual([]);
  const late = await check(t0 + 48 * HOUR, {}, down);
  expect(late.unread).toHaveLength(RELEASE_CLIS.length);
  expect(late.unread.find((a) => a.includes("claude's vendor release"))).toContain("HTTP 503");
  expect((await check(t0 + 49 * HOUR, {}, down)).unread).toEqual([]);
  expect((await check(t0 + 97 * HOUR, {}, down)).unread).toHaveLength(RELEASE_CLIS.length);
  // Claude Code read again: no alert for it; the others' keep coming every two days.
  const after = await check(t0 + 146 * HOUR);
  expect(after.unread).toHaveLength(RELEASE_CLIS.length - 1);
  expect(after.unread.some((a) => a.includes("claude's"))).toBe(false);
});

test("releases faster than the soak: the newest that finished its soak with its turns reaches every computer", async () => {
  f = await setup();
  const t0 = Date.parse("2026-12-01T00:00:00Z");
  await check(t0);
  await turns("2.1.0", 40, 2, t0 + HOUR);
  await turns(NEW, CANARY_TURNS, 1, t0 + HOUR);
  // A newer one under the soak: the first is replaced after 5 h, too short a canary to go anywhere.
  const quick = await check(t0 + 5 * HOUR, {}, claudeAt("9.0.1"));
  expect(quick.fleet).toEqual([]);
  expect(await release()).toMatchObject({ state: "replaced" });
  expect((await check(t0 + 12 * HOUR, {}, claudeAt("9.0.1"))).fleet).toEqual([]);

  // Replaced only after its soak, with its turns: it goes to every computer all the same.
  await check(t0 + 13 * HOUR, {}, claudeAt("9.0.1"));
  await turns("9.0.1", CANARY_TURNS, 0, t0 + 13 * HOUR);
  const next = await check(t0 + 14 * HOUR, {}, claudeAt("9.0.2"));
  expect(next.found).toEqual(["claude 9.0.2"]);
  expect(next.fleet).toEqual(["claude 9.0.1"]);
  const rows = await f.db.select().from(schema.cliReleases);
  expect(effectivePins(rows, f.org.id, settings()).pins.claude.version).toBe("9.0.1");
  expect(effectivePins(rows, CANARY_ORG, settings()).pins.claude.version).toBe("9.0.2");
});

test("a canary replaced by one that is then held is a canary again, and reaches every computer", async () => {
  f = await setup();
  const t0 = Date.parse("2026-12-01T00:00:00Z");
  await check(t0);
  await turns("2.1.0", 40, 2, t0 + HOUR);
  await turns(NEW, 10, 0, t0 + HOUR);
  await check(t0 + 2 * HOUR, {}, claudeAt("9.0.1"));
  expect(await release()).toMatchObject({ state: "replaced" });
  await turns("9.0.1", CANARY_TURNS, 10, t0 + 3 * HOUR);
  expect((await check(t0 + 4 * HOUR, {}, claudeAt("9.0.1"))).held).toEqual(["claude 9.0.1"]);
  // The next hour: canary computers are sent the earlier one again, so it is a canary again.
  await check(t0 + 5 * HOUR, {}, claudeAt("9.0.1"));
  expect(await release()).toMatchObject({ state: "canary" });
  const rows = await f.db.select().from(schema.cliReleases);
  expect(effectivePins(rows, CANARY_ORG, settings()).pins.claude.version).toBe(NEW);
  await turns(NEW, 10, 0, t0 + 5 * HOUR);
  expect((await check(t0 + 7 * HOUR, {}, claudeAt("9.0.1"))).fleet).toEqual([`claude ${NEW}`]);
});

test("nothing reaching every computer for 7 days: one alert, counted from the oldest release waiting", async () => {
  f = await setup();
  const t0 = Date.parse("2026-12-01T00:00:00Z");
  const day = 24 * HOUR;
  await check(t0);
  expect((await check(t0 + 6 * day, {}, claudeAt("9.0.1"))).alerts).toEqual([]);
  const late = await check(t0 + 7 * day, {}, claudeAt("9.0.2"));
  const waited = late.alerts.filter((a) => a.includes("for 7 days"));
  expect(waited).toHaveLength(1);
  expect(waited[0]).toContain("the newest waiting, 9.0.2");
  expect((await check(t0 + 7 * day + HOUR, {}, claudeAt("9.0.2"))).alerts).toEqual([]);
});

test("a build hashed here waits for a second download that matches; a mismatch is held at once with an alert", async () => {
  f = await setup();
  const { version, routes } = cursorSite();
  const t0 = Date.parse("2026-12-01T00:00:00Z");
  await check(t0, {}, routes);
  expect(await release("cursor", version)).toMatchObject({ state: "canary", confirmedAt: null });
  // Too soon for the second download.
  await check(t0 + 10 * 60_000, {}, routes);
  expect((await release("cursor", version))?.confirmedAt).toBeNull();

  const changed = {
    ...routes,
    [`https://downloads.cursor.com/lab/${version}/linux/x64/agent-cli-package.tar.gz`]: new TextEncoder().encode("x"),
  };
  const tofu = await check(t0 + 31 * 60_000, {}, changed);
  expect(tofu.alerts).toHaveLength(1);
  expect(tofu.alerts[0]).toContain("didn't match the first");
  const mismatch = await release("cursor", version);
  expect(mismatch).toMatchObject({ state: "held", confirmedAt: null });
  expect(mismatch?.reason).toContain("didn't match");
  const rows = await f.db.select().from(schema.cliReleases);
  expect(effectivePins(rows, CANARY_ORG, settings()).pins.cursor).toEqual(CLI_PINS.cursor);

  // A mismatch is final: not downloaded again, even if the bytes are back, and alerted once.
  expect((await check(t0 + 2 * HOUR, {}, routes)).alerts).toEqual([]);
  expect((await release("cursor", version))?.confirmedAt).toBeNull();
});

test("a build hashed here that downloads the same 30 minutes later goes to the canary computers", async () => {
  f = await setup();
  const { version, routes } = cursorSite();
  const t0 = Date.parse("2026-12-01T00:00:00Z");
  await check(t0, {}, routes);
  await check(t0 + 31 * 60_000, {}, routes);
  expect((await release("cursor", version))?.confirmedAt).toEqual(new Date(t0 + 31 * 60_000));
  const rows = await f.db.select().from(schema.cliReleases);
  expect(effectivePins(rows, CANARY_ORG, settings()).pins.cursor.version).toBe(version);
  expect(effectivePins(rows, f.org.id, settings()).pins.cursor).toEqual(CLI_PINS.cursor);
});

test("a hold made while the job runs stands: the job changes, counts and tells nothing for that release", async () => {
  f = await setup();
  const { version, routes } = cursorSite();
  const t0 = Date.parse("2026-12-01T00:00:00Z");
  await check(t0, {}, routes);
  let land = () => {};
  const pending = new Promise<void>((done) => {
    land = done;
  });
  let downloading = () => {};
  const started = new Promise<void>((done) => {
    downloading = done;
  });
  const site = vendors(routes);
  const told: unknown[] = [];
  f.pubsub.subscribe(MACHINE_CONTROL_TOPIC, (m) => void told.push(m));
  const job = checkCliReleases({
    db: f.db,
    pubsub: f.pubsub,
    settings: settings(),
    now: () => t0 + 31 * 60_000,
    fetch: (async (input: string | URL) => {
      if (String(input).includes("agent-cli-package")) {
        downloading();
        await pending;
      }
      return site(input);
    }) as unknown as typeof fetch,
  });
  await started;
  await setCliReleaseState({ db: f.db, pubsub: f.pubsub }, "cursor", version, "held");
  told.length = 0;
  land();
  const out = await job;
  expect(out).toEqual({ found: [], fleet: [], held: [] });
  expect(await release("cursor", version)).toMatchObject({ state: "held", confirmedAt: null });
  expect(told).toEqual([]);
});

test("each computer's pins: never below the code's; canary computers get the newest not held", async () => {
  f = await setup();
  const at = new Date();
  const row = (version: string, state: "canary" | "fleet" | "held" | "replaced", confirmed = true) => ({
    cli: "claude",
    version,
    channel: "stable",
    builds: CLI_PINS.claude.builds as Record<string, unknown>,
    foundAt: at,
    state,
    stateAt: at,
    confirmedAt: confirmed ? at : null,
    reason: null,
    alertedAt: null,
  });
  const older = { ...row("0.100.0", "fleet"), cli: "codex", builds: CLI_PINS.codex.builds as Record<string, unknown> };
  const rows = [
    row("9.0.0", "fleet"),
    row("9.0.5", "replaced"),
    row("9.1.0", "held"),
    row("9.2.0", "canary", false),
    older,
  ];

  const fleet = effectivePins(rows, f.org.id, settings());
  expect(fleet.pins.claude.version).toBe("9.0.0");
  expect(fleet.pins.codex).toEqual(CLI_PINS.codex);
  expect(fleet.released).toEqual(["claude"]);

  const canary = effectivePins(rows, CANARY_ORG, settings());
  expect(canary.pins.claude.version).toBe("9.0.5");
  // Held after it reached every computer: no computer new gets it; one that has it keeps it (its runner's rule).
  const heldFleet = effectivePins([row("9.0.0", "held")], f.org.id, settings());
  expect(heldFleet.pins.claude).toEqual(CLI_PINS.claude);

  // Off: the code's pins alone, nothing released.
  expect(effectivePins(rows, CANARY_ORG, settings({ on: false }))).toEqual({ pins: { ...CLI_PINS }, released: [] });
});

test("connected computers are sent their pins at hello, and again when a release changes state", async () => {
  f = await setup();
  const hub = createMachineHub({
    db: f.db,
    pubsub: f.pubsub,
    replicaId: "replica-a",
    cliReleases: settings({ canaryOrgs: [] }),
  });
  hubs.push(hub);
  const paired = await pairMachine({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, { ...RUNNER, exec: true });
  const runner = fakeRunner(hub);
  await runner.hello(paired.token, { protocol: Math.max(RUNNER.protocol, CLI_RELEASES_PROTOCOL) });
  const pinFrames = () =>
    runner.sent.filter((s) => s.type === "clis.pins") as Extract<ServerFrame, { type: "clis.pins" }>[];
  expect(pinFrames()).toHaveLength(1);
  expect(pinFrames()[0]).toMatchObject({ pins: { claude: { version: CLI_PINS.claude.version } }, released: [] });

  const events: unknown[] = [];
  f.pubsub.subscribe(MACHINE_CONTROL_TOPIC, (e) => events.push(e));
  await check(Date.now(), { canaryOrgs: [] });
  expect(events).toContainEqual({ type: CLI_RELEASES_EVENT });
  await new Promise((done) => setTimeout(done, 20));
  expect(pinFrames().at(-1)).toMatchObject({ pins: { claude: { version: NEW } }, released: ["claude"] });
});

test("a runner that would take a lower pin later is sent the code's pins alone", async () => {
  f = await setup();
  await check(Date.now(), { canaryOrgs: [] });
  const hub = createMachineHub({
    db: f.db,
    pubsub: f.pubsub,
    replicaId: "replica-a",
    cliReleases: settings({ canaryOrgs: [] }),
  });
  hubs.push(hub);
  const paired = await pairMachine({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, { ...RUNNER, exec: true });
  const runner = fakeRunner(hub);
  await runner.hello(paired.token, { protocol: CLI_RELEASES_PROTOCOL - 1 });
  const frame = runner.sent.find((s) => s.type === "clis.pins") as Extract<ServerFrame, { type: "clis.pins" }>;
  expect(frame).toMatchObject({ pins: { claude: { version: CLI_PINS.claude.version } }, released: [] });
});

test("a rise is half again the failures before and 5 points more, or one turn in four with too few to compare", () => {
  expect(failureRise({ runs: 19, failed: 19, baseRuns: 100, baseFailed: 0 })).toBe(false);
  expect(failureRise({ runs: 20, failed: 2, baseRuns: 100, baseFailed: 10 })).toBe(false);
  expect(failureRise({ runs: 20, failed: 5, baseRuns: 100, baseFailed: 10 })).toBe(true);
  expect(failureRise({ runs: 20, failed: 5, baseRuns: 5, baseFailed: 0 })).toBe(false);
  expect(failureRise({ runs: 20, failed: 6, baseRuns: 5, baseFailed: 0 })).toBe(true);
});
