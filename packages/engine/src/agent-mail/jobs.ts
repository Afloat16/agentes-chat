import { AgentMailError, MailAuthError } from "@agenteschat/adapters";
import { and, type Database, eq, isNull, schema } from "@agenteschat/db";
import { enqueue, type JobContext, type JobHandlers, type OutboxJob } from "../outbox";
import { claimSweep } from "../server-tasks";
import { openOrg } from "../standing";
import {
  AGENT_MAIL_PROVISION_JOB,
  AGENT_MAIL_RELEASE_JOB,
  AGENT_MAIL_RENAME_JOB,
  agentMailFor,
  agentMailServer,
  releaseLate,
  renameJob,
} from "./addresses";
import { fromNames } from "./names";

const { agentAddresses, agents, organizations } = schema;

const REPORTED_EVERY_MS = 3600_000;

/**
 * `error`, to throw from a job. A refused key, a limit of the account or an outage fails every job of every workspace
 * alike: each cause is reported once an hour, the others only fail. `final`: the job's last attempt.
 */
export async function mailJobError(db: Database, error: unknown, final = false): Promise<unknown> {
  const cause = error instanceof MailAuthError ? "key" : error instanceof AgentMailError ? error.code : null;
  // An attempt that is made again is not reported, so it doesn't take the hour's turn.
  if (!cause || (error instanceof AgentMailError && error.retryable && !final)) return error;
  if (await claimSweep(db, `agentMail:${cause}`, REPORTED_EVERY_MS)) return error;
  return Object.assign(error as Error, { reported: true });
}

async function addressWithNames(db: Database, addressId: string) {
  const [row] = await db
    .select({
      id: agentAddresses.id,
      orgId: agentAddresses.orgId,
      address: agentAddresses.address,
      inboxId: agentAddresses.inboxId,
      enabled: agentAddresses.enabled,
      open: openOrg,
      agent: agents.name,
      workspace: organizations.name,
    })
    .from(agentAddresses)
    .innerJoin(agents, eq(agents.id, agentAddresses.agentId))
    .innerJoin(organizations, eq(organizations.id, agentAddresses.orgId))
    .where(eq(agentAddresses.id, addressId));
  return row ?? null;
}

type AddressNames = NonNullable<Awaited<ReturnType<typeof addressWithNames>>>;

async function provision(db: Database, addressId: string, address: string) {
  const row = await addressWithNames(db, addressId);
  // Its agent or workspace went, maybe with an attempt before this one having made the inbox.
  if (!row) return releaseLate(db, address);
  const mail = agentMailFor(row.orgId);
  // On hold or being deleted, a workspace uses none of the inboxes the provider makes in an hour for the whole server.
  // The sweep asks again once it is open.
  if (!mail || row.inboxId || !row.enabled || !row.open) return;
  const unmade = and(eq(agentAddresses.id, addressId), isNull(agentAddresses.inboxId));
  let inboxId: string;
  try {
    ({ inboxId } = await mail.createInbox({ address: row.address, fromNames: fromNames(row.agent, row.workspace) }));
  } catch (error) {
    if (error instanceof AgentMailError && !error.retryable)
      await db.update(agentAddresses).set({ state: "failed", updatedAt: new Date() }).where(unmade);
    throw error;
  }
  await db.update(agentAddresses).set({ inboxId, state: "ready", updatedAt: new Date() }).where(unmade);
  const now = await addressWithNames(db, addressId);
  if (!now) return releaseLate(db, row.address);
  await renameIfChanged(db, row, now);
}

/** Queues a rename for an inbox given the names of `sent` when it has others by now, however many jobs crossed. */
async function renameIfChanged(db: Database, sent: AddressNames, now: AddressNames | null) {
  if (now && (now.agent !== sent.agent || now.workspace !== sent.workspace)) await enqueue(db, renameJob(now.id));
}

async function rename(db: Database, addressId: string) {
  const row = await addressWithNames(db, addressId);
  const mail = row && agentMailFor(row.orgId);
  if (!row?.inboxId || !mail) return;
  await mail.renameInbox(row.inboxId, fromNames(row.agent, row.workspace));
  await renameIfChanged(db, row, await addressWithNames(db, addressId));
}

/**
 * Not `agentMailFor`: an inbox goes whichever workspaces have the feature now. Every refusal is tried again: with its
 * row gone, only this job knows of the inbox, and what refused it (a narrower key, a proxy) may pass.
 */
async function release(address: string) {
  const server = agentMailServer();
  if (!server) throw new AgentMailError("AGENT_MAIL_* is not set: this inbox can't be deleted", true, "off");
  await server.mail.deleteInbox(address).catch((error) => {
    throw error instanceof AgentMailError ? new AgentMailError(error.message, true, error.code) : error;
  });
}

/** The jobs of agents' own addresses, there with the feature off too: one queued before must not fail as unknown. */
export function agentMailJobHandlers(db: Database): JobHandlers {
  const run = (work: (payload: OutboxJob["payload"]) => Promise<void>) => (job: OutboxJob, ctx: JobContext) =>
    work(job.payload).catch(async (error) => {
      throw await mailJobError(db, error, ctx.finalAttempt);
    });
  return {
    [AGENT_MAIL_PROVISION_JOB]: run((p) => provision(db, String(p.addressId), String(p.address))),
    [AGENT_MAIL_RENAME_JOB]: run((p) => rename(db, String(p.addressId))),
    [AGENT_MAIL_RELEASE_JOB]: run((p) => release(String(p.address))),
  };
}
