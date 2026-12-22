# 0327. New coding CLIs without a release: the server follows the vendors, behind a canary

- Status: Accepted
- Date: 2026-12-21
- Amends: ADR 0228 §6 (the pins and how they keep up)
- Code: providers `packages/providers/src/cli-releases.ts` (`readCliRelease`, `CLI_VENDOR_URLS`, `HASHED_HERE`,
  `hashesHold`, `atVendorAddress`), `cli-pins.ts` (`isNewerVersion`), `scripts/cli-pins.ts` (now reads through it);
  engine `packages/engine/src/cli-releases.ts` (`checkCliReleases`, `effectivePins`, `isCanaryOrg`, `liveCanaries`,
  `failureRise`, `cliReleaseRows`), `machine-hub.ts` (`sendPins`), `jobs.ts` (`clis.releases`), `outbox.ts`; server
  `apps/server/src/workers.ts`, `engine.ts`; adapters `machine-protocol.ts` (`clis.pins` `released`,
  `CLI_RELEASES_PROTOCOL`); runner `apps/server/runner/cli-copies.ts` (`pinJitterMs`, `systemCopy`, `setPins`,
  `copiesToRemove`), `daemon.ts`, `connection.ts`; config `CLI_RELEASES`, `CLI_CHANNEL`,
  `CLI_CANARY_ORGS`, `CLI_SOAK_HOURS`; db `cli_releases` (migration 0495)

## Context

A computer runs each coding CLI at the version the server's code pins (ADR 0228 §6). A vendor's new release reached
computers only through a pull request to the pins, its review, a merge and a deploy, and on a server's own computers
whose image installs the CLIs, through a new image as well. When a model provider ships a new model, the CLI that
names it by its short alias usually needs its newest version, so every new model waited for that chain, for hours to
days, and self-hosted servers waited for a tagged release.

## Decision

### 1. The server reads the vendors' releases itself

An hourly job (`clis.releases`, one per hour across processes by its outbox key) reads each coding CLI's newest release
the way `scripts/cli-pins.ts` does, from the same module (`readCliRelease`):

- **Only the vendor's addresses.** Every build of a release has to sit under its CLI's prefixes (`CLI_VENDOR_URLS`),
  compared on the parsed address (`atVendorAddress`), so a `../` in a vendor's manifest can't step out of the path,
  pass the runner's own checks (`parseCliPins`: https, a well-formed hash, safe paths), and have a hash. Anything else
  refuses the whole release.
- **The vendor's hash** where it publishes one (Claude Code, Codex, OpenCode, the Antigravity CLI, the Devin CLI). For
  Cursor and Grok Build, which publish none, the server downloads and hashes every build, and downloads them again at
  least 30 minutes later (`HASHED_HERE`): the release is sent to no computer until both match. A mismatch holds it at
  once, for good, with one alert: the same address served other bytes, which a person looks at.
- **Channel.** `CLI_CHANNEL` picks Claude Code's `stable` (default) or `latest`; the other CLIs have one.
- Git for Windows stays on the code's pin: it thinks for no agent, so no turn could prove a release of it.

A release newer than every pin known, with a build for every system the code's pin has, is kept in `cli_releases` as
`canary`; one still missing a system is read again the next hour. A system the vendor publishes no build for at all
(the Antigravity CLI's per-system manifest answering 404, which names no version, unlike a release part-way out) is
left out instead, and a runner on that system keeps the pin it has (§3). A canary the code's pin caught up with goes to
no computer, so it is neither judged nor alerted on. A CLI whose release can't be read for 48 hours raises one alert,
and another each 48 hours it stays so (when each CLI was last read: `server_tasks`, `clis.read:<cli>`).

### 2. Canary, soak, then every computer

- **Canary.** The computers of the workspaces in `CLI_CANARY_ORGS` are sent it at once. With none named (a
  self-hosted server, typically), every computer on the server is a canary one: the server's own turns are the
  evidence.
- **Every computer** (`fleet`) once it was `CLI_SOAK_HOURS` (6) on the canary and at least 20 turns that ended with it
  (`agent_runs.cli`, the CLI and version a run thought with) fail no more often than the same CLI's other versions over
  the same time (`failureRise`: half again more and 5 points, or past one turn in four when too few ran on the others).
  Age alone never promotes: a canary no turn ran stays one. Turns are counted over 7 days at most.
- **Held** on a rise, with one alert (the error reports and the log): it reaches no computer that doesn't have it. A
  release still waiting two days after it was found raises one alert too. A person decides what happens next.
- **Replaced.** A canary a newer confirmed release not held took over leaves the canary state (`replaced`). Its soak
  ends there, but its turns still count: of the releases above what every computer has, the newest that finished its
  soak with its turns and no rise goes to every computer, so a vendor releasing faster than the soak still reaches the
  fleet. When every newer release was held, canary computers are sent it again and it is a canary again. A release of
  a CLI waiting 7 days with none reaching every computer (counted from the oldest waiting, or the last that reached
  every computer when that came later) raises one alert, and another each 7 days it stays so.
- **Watched after.** For 7 days after it went to every computer, the newest `fleet` release of each CLI is checked the
  same way; a rise raises one alert. Computers keep it; holding it stops it reaching more.

### 3. What a computer is sent, and what it keeps

`effectivePins` gives each computer the higher of the code's pin and the newest `fleet` release; a canary computer
gets the newest confirmed release not held. Never older than the code's pins. Every replica's hub sends its computers
their pins again when a release changes state (`machines:control`, `clis.releases`). `CLI_RELEASES=off` sends the
code's pins alone.

What a computer is sent can go down: a release held after it went out, `CLI_RELEASES=off`, a workspace taken out of
`CLI_CANARY_ORGS`. What it runs never does, and the runner is where that holds (`CLI_RELEASES_PROTOCOL`):

- **A lower pin is ignored** for a CLI whose copy at the current pin is on the disk, or below the pin whose copy last
  ran while a newer one still downloads; it is taken where no copy ran above it (sent, then held before the computer's
  moment to download it), so a hold stops a release from spreading and takes nothing back. A download that lands after
  its pin was taken back isn't used, unless a turn waited for it (a first download): that turn runs it, and it is
  then this CLI's pin, recorded as the one that ran. There is no rollback, as a rollback is a downgrade.
- **A pin with no build for this system** (a vendor that stopped publishing one) never replaces one that has it, and a
  kept one with it stays over a built-in one without across a restart.
- **`released` is kept for good.** Once a CLI was named released, a system-mode runner keeps reading its image's copy
  by its real version, so a code pin that catches up with a release (and so names it no longer) doesn't send turns
  back to the image's older copy.
- **All three are on disk** (`cli-pins.json`, `cli-released.json`, and the pin that last ran in `cli-ran.json`), so a
  restart runs on them before the server's list comes, and a turn right after one runs the copy that last ran while
  the new pin's copy downloads, unless the person's own copy is newer than it (theirs ran since). The pins kept there
  and the runner's built-in ones meet at the newer of each.
- **An older runner** would take any pin it is sent: below `CLI_RELEASES_PROTOCOL` it gets the code's pins alone, as
  before.
- **Earlier copies stay** while a turn may still start them by their path (`copiesToRemove`, ADR 0228 §6), so a pin
  moving under a running turn cuts nothing.

### 4. The runner

- **Jitter.** After a new pin, a runner's background fetches wait for its own moment within 30 minutes (a hash of the
  computer's id), so a host's computers don't download at once after a deploy's reconnects. A copy already on disk is
  used at once, and a turn or a sign-in asking for the CLI never waits for the jitter. In system mode it never waits
  for the download either: the runner's copy that last ran, else the agents' own, runs that turn while the release
  downloads in the background.
- **System mode.** The image's copy (`/usr/local/bin`, installed by the computer's setup) was always read as the pin,
  so those computers never fetched one. The frame now names the CLIs whose pin is a release the server moved to
  (`clis.pins` `released`); for those alone the runner reads the image's copy by its real `--version` and, where it is
  older, fetches the release into `/opt/agentes-runner/clis` (root's, closed to every other user's writes) and runs it
  for the agents; an image copy that is newer stays. Nothing changes on those computers until a release is moved.
  The image's links on the PATH are left as they are: the runner links only where nothing else is.

## Consequences

- A new CLI version reaches the canary computers within the hour, and every computer once 20 turns and the soak
  proved it, with no deploy, on the Cloud and on every self-hosted server alike. A self-hosted server with no canary
  workspaces sends it to all its computers at once and promotes it only on its own turns.
- A bad release stops spreading at the canary. The canary computers keep it, and carry the risk of each new version
  first.
- Every server reads the vendors hourly while `CLI_RELEASES` is on (SELF_HOSTING.md, Optional services).
- Cursor and Grok Build cost the server two downloads of every build per new version.
- Before: a CLI's turns ran the pins of the deployed code. Now the runs' CLI versions can move between deploys;
  `agent_runs.cli` records which one each run used.
- The desktop app keeps the list bundled in it (ADR 0265 §3): moving it too needs signed pin lists.
- An operator reads the releases at `GET /api/operator/v1/clis/releases` (each live canary with its turns) and holds
  one or sends it to every computer at `PUT /api/operator/v1/clis/releases/{cli}/{version}/state` (`held`, `fleet`).
  Every hub hears it at once. Holding one that already went to every computer stops it reaching more; computers that
  have it keep it (§3). A release whose hash never held can't go to every computer (409 `unconfirmed`), so holding one
  before its hash is confirmed is final: the job stops checking its hash. The hourly job
  changes a release only from the state it read, so a person's hold or promotion made while it runs stands.
- `GET /api/machines/cli-pins`, public and rate limited, gives the pins every computer is sent (no canary's), from the
  hub's cached rows: what a machine image installs before its runner connects, so a new computer starts on them.
- Not built: a gradual ramp across the fleet, and rolling a release back.
