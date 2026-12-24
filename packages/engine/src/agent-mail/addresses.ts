import type { AgentMail } from "@agenteschat/adapters";
import { and, type Database, type Executor, eq, isNull, type SQL, schema, sql } from "@agenteschat/db";
import { sha256 } from "../crypto";
import { type EnqueueInput, enqueue, enqueueBatch } from "../outbox";
import { reserveAddress, workspaceMailSlug } from "./names";

const { agentAddresses, agents, organizationSettings } = schema;

export type AgentAddress = typeof agentAddresses.$inferSelect;

/** Creates an address's inbox at the provider. */
export const AGENT_MAIL_PROVISION_JOB = "agent_mail.provision";
/** Deletes the inbox of an address that is gone here. */
export const AGENT_MAIL_RELEASE_JOB = "agent_mail.release";
/** Puts the agent's and the workspace's names as they are now on an inbox. */
export const AGENT_MAIL_RENAME_JOB = "agent_mail.rename";

/** Its attempts end within the sweep's `STUCK_MS`, which then queues another job. */
const PROVISION_ATTEMPTS = 5;
/** About three days: once its row is gone, nothing but this job knows of the inbox. */
const RELEASE_ATTEMPTS = 30;
/** Longer than making an inbox takes: one asked for before its address went is there by then, its answer lost or not. */
const INBOX_LANDS_MS = 3 * 60_000;

let running: { mail: AgentMail; onlyOrgs: string[] | null } | null = null;

/** Agents' own email on this server (`AGENT_MAIL_*`), set at boot; no adapter: there is none. */
export function setAgentMailServer(mail: AgentMail | null, onlyOrgs: string[] | null = null): void {
  running = mail && { mail, onlyOrgs };
}

/** The adapter and the only workspaces that have the feature (null: all), whichever one is asked about. */
export const agentMailServer = () => running;

/** The email adapter for a workspace's agents; null where the server or the workspace has none. */
export const agentMailFor = (orgId: string): AgentMail | null =>
  running && (!running.onlyOrgs || running.onlyOrgs.includes(orgId)) ? running.mail : null;

const provisionJob = ({ id, address, attempt }: Pick<AgentAddress, "id" | "address" | "attempt">): EnqueueInput => ({
  // No workspace's job: a reset or a purge would drop it with the inbox half made.
  orgId: null,
  kind: AGENT_MAIL_PROVISION_JOB,
  payload: { addressId: id, address },
  dedupeKey: `${AGENT_MAIL_PROVISION_JOB}:${id}:${attempt}`,
  maxAttempts: PROVISION_ATTEMPTS,
});

const releaseJob = (address: string): EnqueueInput => ({
  orgId: null,
  kind: AGENT_MAIL_RELEASE_JOB,
  payload: { address },
  dedupeKey: `${AGENT_MAIL_RELEASE_JOB}:${sha256(address)}`,
  maxAttempts: RELEASE_ATTEMPTS,
});

/** For a provision that finds its address gone: that one's release may have run before the inbox was made. */
export const releaseLate = (db: Executor, address: string) =>
  enqueue(db, { ...releaseJob(address), dedupeKey: undefined });

/** Queues the deletion of the inboxes behind the addresses that match, whose rows the same transaction deletes. */
export async function releaseAddresses(tx: Executor, which: SQL): Promise<void> {
  const rows = await tx
    .select({ address: agentAddresses.address, inboxId: agentAddresses.inboxId })
    .from(agentAddresses)
    .where(which);
  const landed = new Date(Date.now() + INBOX_LANDS_MS);
  await enqueueBatch(
    tx,
    rows.map((row) => ({ ...releaseJob(row.address), runAt: row.inboxId ? undefined : landed })),
  );
}

/**
 * Gives an agent its address, unless it has one, is gone, or the workspace has no agents' email. `enabled: false` only
 * reserves it: its inbox is made when someone turns it on. Never waits on the provider: a job makes the inbox.
 */
export async function giveAddress(
  tx: Executor,
  agent: { id: string; orgId: string },
  enabled = true,
): Promise<AgentAddress | null> {
  const mail = agentMailFor(agent.orgId);
  if (!mail) return null;
  // The workspace's settings before the agent, the order everything that locks both takes them in.
  const slug = await workspaceMailSlug(tx, agent.orgId);
  const [live] = await tx
    .select({ handle: agents.handle })
    .from(agents)
    .where(and(eq(agents.id, agent.id), eq(agents.orgId, agent.orgId), isNull(agents.deletedAt)))
    .for("update");
  if (!live || (await currentAddress(tx, agent.id))) return null;
  const address = await reserveAddress(tx, live.handle, `${slug}.${mail.domain}`);
  const [row] = await tx
    .insert(agentAddresses)
    .values({ orgId: agent.orgId, agentId: agent.id, address, enabled })
    .returning();
  if (!row) throw new Error("address insert returned nothing");
  if (enabled) await enqueue(tx, provisionJob(row));
  return row;
}

/** The address an agent writes from, whatever its state. */
export async function currentAddress(db: Executor, agentId: string): Promise<AgentAddress | null> {
  const [row] = await db
    .select()
    .from(agentAddresses)
    .where(and(eq(agentAddresses.agentId, agentId), agentAddresses.isCurrent));
  return row ?? null;
}

/**
 * A new agent's address, inside the transaction that makes the agent. `wanted`: its creator's choice, else the
 * workspace's. Off is stored too: with no row the backfill would give it one. A failure never costs the agent: the
 * backfill gives it an address later. Except where that would turn on what its creator turned off.
 */
export async function addressForNewAgent(tx: Database, agent: { id: string; orgId: string }, wanted?: boolean) {
  if (!agentMailFor(agent.orgId)) return;
  try {
    await tx.transaction(async (inner) => {
      await giveAddress(inner, agent, wanted ?? (await newAgentsGetAddress(inner, agent.orgId)));
    });
  } catch (error) {
    if (wanted === false) throw error;
  }
}

async function newAgentsGetAddress(db: Executor, orgId: string) {
  const [row] = await db
    .select({ on: organizationSettings.mailNewAgents })
    .from(organizationSettings)
    .where(eq(organizationSettings.orgId, orgId));
  return row?.on ?? true;
}

/**
 * Has an address's inbox made (again): it never was, it failed, or it is gone at the provider. `state`: what it reads
 * meanwhile.
 */
export async function provisionAgain(tx: Executor, addressId: string, state: AgentAddress["state"] = "creating") {
  const [row] = await tx
    .update(agentAddresses)
    .set({ inboxId: null, state, attempt: sql`${agentAddresses.attempt} + 1`, updatedAt: new Date() })
    .where(eq(agentAddresses.id, addressId))
    .returning();
  if (row) await enqueue(tx, provisionJob(row));
  return row ?? null;
}

/**
 * Turns an agent's address on or off; the caller checked who asks. Off keeps the address and its inbox: deleting it
 * would delete its email there and answer senders that the address doesn't exist. On again, email from before now stays
 * out; on for one that failed, it is tried again. Null when there is no such agent, or no agents' email here.
 */
export async function setAddressEnabled(
  db: Database,
  agent: { id: string; orgId: string },
  enabled: boolean,
): Promise<AgentAddress | null> {
  if (!agentMailFor(agent.orgId)) return null;
  return db.transaction(async (tx) => {
    const given = await giveAddress(tx, agent, enabled);
    if (given) return given;
    const [had] = await tx
      .select()
      .from(agentAddresses)
      .where(and(eq(agentAddresses.agentId, agent.id), eq(agentAddresses.orgId, agent.orgId), agentAddresses.isCurrent))
      .for("update");
    if (!had) return null;
    let row = had;
    if (had.enabled !== enabled) {
      const now = new Date();
      const [changed] = await tx
        .update(agentAddresses)
        .set({ enabled, updatedAt: now, ...(enabled ? { receivesFrom: now } : {}) })
        .where(eq(agentAddresses.id, had.id))
        .returning();
      row = changed ?? had;
    }
    const make = enabled && !row.inboxId && (!had.enabled || row.state === "failed");
    return make ? ((await provisionAgain(tx, row.id)) ?? row) : row;
  });
}

/** No dedupe key: one is remembered for months, and a name may come back to what it was within them. */
export const renameJob = (addressId: string): EnqueueInput => ({
  orgId: null,
  kind: AGENT_MAIL_RENAME_JOB,
  payload: { addressId },
});

/**
 * After an agent (`agentId`) or its whole workspace changed name: recipients see the new one. Addresses stay. With the
 * inbox still being made too, and in the transaction that saves the name: the job then finds the inbox, or whoever is
 * making it reads the new name once it is saved (`agent-mail/jobs.ts`).
 */
export async function renameInboxes(db: Executor, orgId: string, agentId?: string): Promise<void> {
  if (!agentMailFor(orgId)) return;
  const rows = await db
    .select({ id: agentAddresses.id })
    .from(agentAddresses)
    .where(
      and(eq(agentAddresses.orgId, orgId), agentId === undefined ? undefined : eq(agentAddresses.agentId, agentId)),
    );
  await enqueueBatch(
    db,
    rows.map(({ id }) => renameJob(id)),
  );
}
