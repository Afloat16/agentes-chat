import type { ErrorReporter, PubSub } from "@agenteschat/adapters";
import { and, type Database, eq, rowsOf, schema, sql } from "@agenteschat/db";
import { CLI_PINS, type CliPin, type CliPins, type PinCli, parseCliPins } from "@agenteschat/providers/cli-pins";
import {
  type CliChannel,
  HASHED_HERE,
  hashesHold,
  isNewerVersion,
  readCliRelease,
} from "@agenteschat/providers/cli-releases";
import { ConflictError, NotFoundError } from "./errors";
import { MACHINE_CONTROL_TOPIC } from "./machines";
import { claimSweep } from "./server-tasks";

/**
 * The coding CLIs follow their vendors' releases behind a canary (ADR 0327): `clis.releases` finds a release newer
 * than every pin known, sends it to the canary computers (`CLI_CANARY_ORGS`' workspaces, or with none named every
 * computer of this server), then to every computer once it proved itself in `CANARY_TURNS` turns, and holds it on a
 * rise in failed turns. `effectivePins` is what one computer is sent: never older than the code's pins. A runner never
 * takes a pin older than the copy it has (`CLI_RELEASES_PROTOCOL`), so a hold or a lower pin only stops a release
 * from spreading.
 */

export interface CliReleaseSettings {
  on: boolean;
  channel: CliChannel;
  canaryOrgs: readonly string[];
  soakHours: number;
}

/** Git for Windows thinks for no agent: no turn could prove a release of it, so it stays on the code's pin. */
export const RELEASE_CLIS: readonly PinCli[] = [
  "claude",
  "codex",
  "cursor",
  "opencode",
  "grok",
  "antigravity",
  "devin",
];
/** Turns with a canary before it may reach every computer, and before its failures count as a rise. */
export const CANARY_TURNS = 20;
/** A build hashed here is downloaded again this long after, and only sent once both hashes match. */
export const CONFIRM_AFTER_MS = 30 * 60_000;
/** A canary still not proven this long after it was found: one alert. */
export const UNPROVEN_ALERT_MS = 48 * 3600_000;
/** A CLI whose vendor release can't be read this long: one alert, and one more each time as long again passes. */
export const UNREAD_ALERT_MS = 48 * 3600_000;
/** A release of a CLI waiting this long with none reaching every computer: one alert, and one more each such stretch. */
export const FLEET_WAIT_ALERT_MS = 7 * 24 * 3600_000;
/**
 * Turns are counted over this long at most, so a count never reads ever older runs; a release that reached every
 * computer is watched for a rise this long after.
 */
export const TURNS_WINDOW_MS = 7 * 24 * 3600_000;
export const CLI_RELEASES_JOB = "clis.releases";
/** What each replica's machine hub hears when a release changed state: it sends its computers their pins again. */
export const CLI_RELEASES_EVENT = "clis.releases";

export type CliReleaseRow = typeof schema.cliReleases.$inferSelect;

/** `server_tasks`' row of when `cli`'s vendor release was last read, or first failed to be with none read before. */
const readKey = (cli: PinCli) => `clis.read:${cli}`;

const pinOf = (row: CliReleaseRow): CliPin | undefined =>
  parseCliPins({ [row.cli]: { version: row.version, builds: row.builds } })?.[row.cli as PinCli];

/** Whether a computer of `orgId` is a canary one: its workspace is named, or none is and every computer is. */
export const isCanaryOrg = (settings: CliReleaseSettings, orgId: string | null | undefined) =>
  settings.canaryOrgs.length === 0 || (!!orgId && settings.canaryOrgs.includes(orgId));

/** The canaries still being proven: confirmed, in `canary` state. At most one per CLI once the job replaced the rest. */
export const liveCanaries = (rows: readonly CliReleaseRow[]) =>
  rows.filter((r) => r.state === "canary" && r.confirmedAt);

/**
 * The pins a computer of `orgId` is sent, and the CLIs whose pin came from a release (a system-mode runner fetches past
 * its image for those alone). Every computer: the newest `fleet` release over the code's pin. A canary computer's: the
 * newest one not held. A held release goes to no computer new; one that has it keeps it, since its runner never takes
 * an older pin. A release whose hash is unconfirmed goes nowhere.
 */
export function effectivePins(
  rows: readonly CliReleaseRow[],
  orgId: string | null | undefined,
  settings: CliReleaseSettings | undefined,
): { pins: CliPins; released: PinCli[] } {
  return pinsOf(rows, settings, !!settings && isCanaryOrg(settings, orgId));
}

/** The pins every computer is sent, no canary's: what a machine image installs (`GET /api/machines/cli-pins`). */
export const fleetPins = (rows: readonly CliReleaseRow[], settings: CliReleaseSettings | undefined) =>
  pinsOf(rows, settings, false).pins;

function pinsOf(
  rows: readonly CliReleaseRow[],
  settings: CliReleaseSettings | undefined,
  canary: boolean,
): { pins: CliPins; released: PinCli[] } {
  const pins: CliPins = { ...CLI_PINS };
  const released = new Set<PinCli>();
  if (!settings?.on) return { pins, released: [] };
  for (const row of rows) {
    const cli = row.cli as PinCli;
    const sent = row.state === "fleet" || (canary && row.state !== "held");
    if (!RELEASE_CLIS.includes(cli) || !row.confirmedAt || !sent) continue;
    if (!isNewerVersion(row.version, pins[cli].version)) continue;
    const pin = pinOf(row);
    if (!pin) continue;
    pins[cli] = pin;
    released.add(cli);
  }
  return { pins, released: [...released] };
}

/**
 * The releases' rows, read again at most every `ttlMs` or after `forget` (a release changed state). A failed read
 * isn't kept: sending the code's pins instead would move computers back.
 */
export function cliReleaseRows(db: Database, ttlMs = 5 * 60_000) {
  let kept: { rows: Promise<CliReleaseRow[]>; at: number } | null = null;
  return {
    rows(): Promise<CliReleaseRow[]> {
      if (!kept || Date.now() - kept.at > ttlMs) {
        const entry = { rows: Promise.resolve(db.select().from(schema.cliReleases)), at: Date.now() };
        entry.rows.catch(() => {
          if (kept === entry) kept = null;
        });
        kept = entry;
      }
      return kept.rows;
    },
    forget() {
      kept = null;
    },
  };
}

export interface CanaryTurns {
  runs: number;
  failed: number;
  /** The same CLI's other versions over the same time. */
  baseRuns: number;
  baseFailed: number;
}

/**
 * Whether a canary fails more than the versions before it, once it ran `CANARY_TURNS`: by half again and 5 points
 * more, or past one turn in four when too few turns ran on the others to compare.
 */
export function failureRise(t: CanaryTurns): boolean {
  if (t.runs < CANARY_TURNS) return false;
  const rate = t.failed / t.runs;
  // ponytail: fixed margins; a test of two proportions if canaries ever run by the thousand.
  if (t.baseRuns < CANARY_TURNS) return rate > 0.25;
  return rate > (t.baseFailed / t.baseRuns) * 1.5 + 0.05;
}

/**
 * The turns that ended since `since` (no further back than `TURNS_WINDOW_MS` before `now`) with `cli`
 * (`agent_runs.cli`, `<cli> <version>`), at `version` and at any other.
 */
export async function canaryTurns(
  db: Database,
  cli: string,
  version: string,
  since: Date,
  now = Date.now(),
): Promise<CanaryTurns> {
  const tag = `${cli} ${version}`;
  const from = new Date(Math.max(since.getTime(), now - TURNS_WINDOW_MS));
  const [row] = rowsOf<CanaryTurns>(
    await db.execute(sql`select
        (count(*) filter (where cli = ${tag}))::int as "runs",
        (count(*) filter (where cli = ${tag} and status = 'failed'))::int as "failed",
        (count(*) filter (where cli <> ${tag}))::int as "baseRuns",
        (count(*) filter (where cli <> ${tag} and status = 'failed'))::int as "baseFailed"
      from agent_runs
      where created_at >= ${from.toISOString()}::timestamptz and status in ('done', 'failed')
        and cli like ${`${cli} %`}`),
  );
  return row ?? { runs: 0, failed: 0, baseRuns: 0, baseFailed: 0 };
}

export interface CliReleaseDeps {
  db: Database;
  pubsub: PubSub;
  settings: CliReleaseSettings;
  errors?: ErrorReporter;
  log?: {
    info(message: string, data?: Record<string, unknown>): void;
    warn(message: string, data?: Record<string, unknown>): void;
  };
  fetch?: typeof fetch;
  now?: () => number;
}

/**
 * The hourly job: each CLI's vendor release read, a new one kept as `canary`, each canary moved on or held. Changes
 * are told to every replica's hub (`CLI_RELEASES_EVENT`), which sends its computers their pins again.
 */
export async function checkCliReleases(
  deps: CliReleaseDeps,
): Promise<{ found: string[]; fleet: string[]; held: string[] }> {
  const out = { found: [] as string[], fleet: [] as string[], held: [] as string[] };
  const { db, settings } = deps;
  if (!settings.on) return out;
  const now = deps.now?.() ?? Date.now();
  const at = new Date(now);
  let changed = false;
  const alert = (row: CliReleaseRow, message: string) => {
    deps.errors?.capture(new Error(message), { cli: row.cli, cli_version: row.version });
    deps.log?.warn(message, { cli: row.cli, version: row.version });
  };
  const alertCli = (cli: PinCli, message: string) => {
    deps.errors?.capture(new Error(message), { cli });
    deps.log?.warn(message, { cli });
  };
  const known = await db.select().from(schema.cliReleases);

  for (const cli of RELEASE_CLIS) {
    let newest: CliPin = CLI_PINS[cli];
    for (const row of known) {
      const pin = row.cli === cli && isNewerVersion(row.version, newest.version) ? pinOf(row) : undefined;
      if (pin) newest = pin;
    }
    let release: CliPin;
    try {
      release = await readCliRelease(cli, {
        channel: cli === "claude" ? settings.channel : "stable",
        known: newest,
        ...(deps.fetch ? { fetch: deps.fetch } : {}),
      });
    } catch (error) {
      deps.log?.warn("couldn't read a coding CLI's release", { cli, error: String(error) });
      await db
        .insert(schema.serverTasks)
        .values({ name: readKey(cli), ranAt: at })
        .onConflictDoNothing();
      const [read] = await db
        .select({ at: schema.serverTasks.ranAt })
        .from(schema.serverTasks)
        .where(eq(schema.serverTasks.name, readKey(cli)));
      if (read && now - read.at.getTime() >= UNREAD_ALERT_MS) {
        if (await claimSweep(db, `clis.unread:${cli}`, UNREAD_ALERT_MS, at)) {
          alertCli(
            cli,
            `${cli}'s vendor release hasn't been read for two days (${String(error)}); its computers stay on what they have.`,
          );
        }
      }
      continue;
    }
    await db
      .insert(schema.serverTasks)
      .values({ name: readKey(cli), ranAt: at })
      .onConflictDoUpdate({ target: schema.serverTasks.name, set: { ranAt: at } });
    if (!isNewerVersion(release.version, newest.version)) continue;
    const confirmed = !HASHED_HERE.has(cli);
    const added = await db
      .insert(schema.cliReleases)
      .values({
        cli,
        version: release.version,
        channel: cli === "claude" ? settings.channel : "stable",
        builds: release.builds as Record<string, unknown>,
        foundAt: at,
        state: "canary",
        stateAt: at,
        confirmedAt: confirmed ? at : null,
      })
      .onConflictDoNothing()
      .returning({ cli: schema.cliReleases.cli });
    if (added.length) {
      out.found.push(`${cli} ${release.version}`);
      changed ||= confirmed;
    }
  }

  const all = await db.select().from(schema.cliReleases);
  // Only from the state read: a person's hold or promotion made while the job ran (`setCliReleaseState`) stands, and
  // the job counts, alerts and tells nothing for a row it didn't change.
  const set = async (row: CliReleaseRow, values: Partial<CliReleaseRow>) => {
    const done = await db
      .update(schema.cliReleases)
      .set(values)
      .where(
        and(
          eq(schema.cliReleases.cli, row.cli),
          eq(schema.cliReleases.version, row.version),
          eq(schema.cliReleases.state, row.state),
        ),
      )
      .returning({ cli: schema.cliReleases.cli });
    if (done.length) Object.assign(row, values);
    return done.length > 0;
  };
  for (const cli of RELEASE_CLIS) {
    const rows = all.filter((r) => r.cli === cli);
    const newerSent = (row: CliReleaseRow) =>
      rows.some((n) => n.confirmedAt && n.state !== "held" && isNewerVersion(n.version, row.version));
    for (const row of rows) {
      // A newer confirmed release not held took over: canary computers are sent that one (`effectivePins`).
      if (row.state === "canary" && newerSent(row)) await set(row, { state: "replaced", stateAt: at });
      // Every newer one was held: canary computers are sent this one again, so it is a canary again.
      else if (
        row.state === "replaced" &&
        row.confirmedAt &&
        !newerSent(row) &&
        isNewerVersion(row.version, CLI_PINS[cli].version)
      ) {
        await set(row, { state: "canary", stateAt: at, reason: null });
      }
    }
    const floor = rows
      .filter((r) => r.state === "fleet")
      .reduce((v, r) => (isNewerVersion(r.version, v) ? r.version : v), CLI_PINS[cli].version);
    // Newest first, each above what every computer has (a canary the code's pin caught up with goes to no computer).
    // A replaced one that finished its soak may still be promoted: releases coming faster than the soak, or a newer one
    // held, don't keep a proven one from every computer.
    const waiting = rows
      .filter((r) => (r.state === "canary" || r.state === "replaced") && isNewerVersion(r.version, floor))
      .sort((a, b) => (isNewerVersion(a.version, b.version) ? -1 : 1));
    let promoted = false;
    for (const row of waiting) {
      const name = `${row.cli} ${row.version}`;
      if (!row.confirmedAt) {
        if (row.state !== "canary") continue;
        const pin = pinOf(row);
        if (pin && now - row.foundAt.getTime() >= CONFIRM_AFTER_MS) {
          const holds = await hashesHold(pin, deps.fetch).catch(() => null);
          if (holds) {
            if (!(await set(row, { confirmedAt: at, stateAt: at, reason: null }))) continue;
            changed = true;
          } else if (holds === false) {
            // Final: the same address served other bytes, which a person looks at now.
            const held = await set(row, {
              state: "held",
              stateAt: at,
              alertedAt: at,
              reason: "a second download of it didn't match the first",
            });
            if (held) {
              alert(row, `${name} is held: a second download of it didn't match the first. It went to no computer.`);
              out.held.push(name);
            }
            continue;
          }
        }
        if (!row.alertedAt && now - row.foundAt.getTime() >= UNPROVEN_ALERT_MS && (await set(row, { alertedAt: at }))) {
          alert(row, `${name} still isn't confirmed by a second download after two days; it went to no computer.`);
        }
        continue;
      }
      // Its soak: from when it first went to the canary computers until a newer one took over (now, for a live one).
      const live = row.state === "canary";
      const soaked = (live ? now : row.stateAt.getTime()) - row.confirmedAt.getTime() >= settings.soakHours * 3600_000;
      if (!live && !soaked) continue;
      const turns = await canaryTurns(db, row.cli, row.version, row.confirmedAt, now);
      if (failureRise(turns)) {
        const held = await set(row, {
          state: "held",
          stateAt: at,
          alertedAt: at,
          reason: `${turns.failed} of ${turns.runs} turns with it failed, ${turns.baseFailed} of ${turns.baseRuns} with the versions before`,
        });
        if (held) {
          alert(
            row,
            `${name} is held: ${row.reason}. No computer that doesn't have it gets it; those that do keep it.`,
          );
          out.held.push(name);
          changed = true;
        }
        continue;
      }
      // Age alone never promotes: a canary no turn ran stays one.
      if (soaked && turns.runs >= CANARY_TURNS) {
        if (await set(row, { state: "fleet", stateAt: at, reason: null, alertedAt: null })) {
          deps.log?.info("a coding CLI's release goes to every computer", { cli: row.cli, version: row.version });
          out.fleet.push(name);
          changed = true;
          promoted = true;
          break;
        }
        continue;
      }
      if (!live || !(await set(row, { reason: `${turns.runs} turns with it so far` }))) continue;
      if (!row.alertedAt && now - row.foundAt.getTime() >= UNPROVEN_ALERT_MS && (await set(row, { alertedAt: at }))) {
        alert(row, `${name} has been on the canary computers for two days and isn't proven yet: ${row.reason}.`);
      }
    }
    // Each canary's own two-day alert restarts with every newer one: this one counts from the oldest still waiting, or
    // from the last release that reached every computer when that came later.
    const since = Math.max(
      Math.min(...waiting.flatMap((r) => (r.confirmedAt ? [r.confirmedAt.getTime()] : []))),
      ...rows.filter((r) => r.state === "fleet").map((r) => r.stateAt.getTime()),
    );
    if (
      !promoted &&
      now - since >= FLEET_WAIT_ALERT_MS &&
      (await claimSweep(db, `clis.fleet-wait:${cli}`, FLEET_WAIT_ALERT_MS, at))
    ) {
      const top = waiting[0];
      alertCli(
        cli,
        `No release of ${cli} has reached every computer for 7 days; the newest waiting, ${top?.version}: ${top?.reason ?? "not proven yet"}.`,
      );
    }
  }
  // The release every computer gets is still watched for a while: a rise raises one alert, and a person decides.
  for (const cli of RELEASE_CLIS) {
    const fleet = all
      .filter((r) => r.cli === cli && r.state === "fleet")
      .reduce<CliReleaseRow | null>((a, r) => (!a || isNewerVersion(r.version, a.version) ? r : a), null);
    if (!fleet || fleet.alertedAt || now - fleet.stateAt.getTime() >= TURNS_WINDOW_MS) continue;
    const turns = await canaryTurns(db, fleet.cli, fleet.version, fleet.stateAt, now);
    if (!failureRise(turns)) continue;
    const reason = `${turns.failed} of ${turns.runs} turns with it failed, ${turns.baseFailed} of ${turns.baseRuns} with the versions before`;
    if (!(await set(fleet, { alertedAt: at, reason }))) continue;
    alert(
      fleet,
      `${cli} ${fleet.version} went to every computer and fails more often since: ${reason}. Computers keep it; holding it stops it reaching more.`,
    );
  }

  if (changed) await deps.pubsub.publish(MACHINE_CONTROL_TOPIC, { type: CLI_RELEASES_EVENT }).catch(() => undefined);
  return out;
}

/**
 * A person's hold or promotion of one release, as the job's own: `held` sends it to no computer that doesn't have it
 * (one that has it keeps it: its runner never takes an older pin), `fleet` to every computer at once, watched for a
 * rise as the job's own promotions are. A release whose hash never held can't go to every computer.
 */
export async function setCliReleaseState(
  deps: { db: Database; pubsub: PubSub; now?: () => number },
  cli: string,
  version: string,
  state: "held" | "fleet",
): Promise<CliReleaseRow> {
  const where = and(eq(schema.cliReleases.cli, cli), eq(schema.cliReleases.version, version));
  const [row] = await deps.db.select().from(schema.cliReleases).where(where);
  if (!row) throw new NotFoundError(`No release ${version} of ${cli}`);
  if (row.state === state) return row;
  if (state === "fleet" && !row.confirmedAt) {
    throw new ConflictError(`${cli} ${version}'s hash isn't confirmed`, "unconfirmed");
  }
  const at = new Date(deps.now?.() ?? Date.now());
  const [updated] = await deps.db
    .update(schema.cliReleases)
    .set({ state, stateAt: at, reason: state === "held" ? "held by an operator" : null, alertedAt: null })
    .where(where)
    .returning();
  await deps.pubsub.publish(MACHINE_CONTROL_TOPIC, { type: CLI_RELEASES_EVENT }).catch(() => undefined);
  return updated ?? row;
}
