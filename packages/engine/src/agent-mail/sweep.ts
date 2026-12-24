import { and, asc, type Database, eq, inArray, isNull, lt, or, rowsOf, type SQL, schema, sql } from "@agenteschat/db";
import { openOrg } from "../standing";
import { type AgentAddress, agentMailServer, FIRST_ID, giveAddress, provisionAgain } from "./addresses";

const { agentAddresses, agentMailDomains, organizations } = schema;

/** Inboxes asked for in one turn: at one a minute, half of what the provider creates in an hour stays for new agents. */
export const INBOXES_PER_TURN = 5;
/** An address still being made after this has no job left (`PROVISION_ATTEMPTS`). */
const STUCK_MS = 15 * 60_000;
const ATTEMPTS = 6;
const FAILED_RETRY_MS = 86_400_000;
/** Agents looked at in one turn, a page at a time. */
export const BACKFILL_PAGE = 500;
export const BACKFILL_PAGES = 4;

/**
 * The sweep of agents' addresses, a turn a minute: inboxes whose job gave up are asked for again, and agents without
 * an address (made before the feature, or outside `createAgent`) get one, `INBOXES_PER_TURN` in all. It walks the
 * agents by id, a few pages a turn, once for workspaces at work this week and then for all: finding who has none costs
 * the same on any number of agents. Where it stopped is this process's memory; starting over only looks again.
 */
export function createAgentMailSweep(db: Database) {
  let after = FIRST_ID;
  let activeOnly = true;

  return async function turn(now = new Date()): Promise<number> {
    const server = agentMailServer();
    if (!server) return 0;
    const { onlyOrgs } = server;
    let left = INBOXES_PER_TURN - (await retryInboxes(db, onlyOrgs, now));
    const failures: unknown[] = [];
    for (let page = 0; page < BACKFILL_PAGES && left > 0; page++) {
      const rows = await agentsAfter(db, after, { activeOnly, onlyOrgs });
      for (const row of rows) {
        if (row.lacks && left === 0) break;
        after = row.id;
        if (!row.lacks) continue;
        left--;
        // A transaction each: none holds a name or a row another agent's creation waits for longer than its own.
        await db.transaction((tx) => giveAddress(tx, row)).catch((error) => failures.push(error));
      }
      if (rows.length === BACKFILL_PAGE || after !== (rows.at(-1)?.id ?? after)) continue;
      after = FIRST_ID;
      activeOnly = !activeOnly;
      if (activeOnly) break;
    }
    if (failures.length > 0) throw failures[0];
    return INBOXES_PER_TURN - left;
  };
}

/** The next page of agents by id, each marked if it should have an address and has none. */
async function agentsAfter(
  db: Database,
  after: string,
  { activeOnly, onlyOrgs }: { activeOnly: boolean; onlyOrgs: string[] | null },
) {
  // Laterals with a limit, so each agent is a few index lookups whatever the planner makes of the tables' sizes.
  const atWork = sql`exists (select 1 from agent_runs r where r.org_id = a.org_id
    and r.finished_at > now() - interval '7 days')`;
  const has = onlyOrgs ? sql`a.org_id in ${onlyOrgs.length > 0 ? onlyOrgs : [FIRST_ID]}` : sql`true`;
  const rows = await db.execute(sql`
    select a.id, a.org_id as "orgId", l.lacks is not null as lacks
    from (select id, org_id, deleted_at, archived_at from agents
      where id > ${after}::uuid order by id limit ${BACKFILL_PAGE}) a
    left join lateral (
      select true as lacks from organizations
      left join organization_settings s on s.org_id = organizations.id
      where organizations.id = a.org_id and a.deleted_at is null and a.archived_at is null and ${has}
        and ${openOrg} and organizations.reset_requested_at is null
        and s.mail_new_agents is not false
        and not exists (select 1 from agent_addresses x where x.agent_id = a.id and x.is_current)
        and ${activeOnly ? atWork : sql`true`}
      limit 1) l on true
    order by a.id`);
  return rowsOf<{ id: string; orgId: string; lacks: boolean }>(rows);
}

/** Asks again for the inboxes nobody made: stuck for a while, or failed a day ago. Returns how many it asked for. */
async function retryInboxes(db: Database, onlyOrgs: string[] | null, now: Date): Promise<number> {
  const before = (state: AgentAddress["state"], ms: number): SQL | undefined =>
    and(eq(agentAddresses.state, state), lt(agentAddresses.updatedAt, new Date(now.getTime() - ms)));
  const due = await db
    .select({ id: agentAddresses.id, state: agentAddresses.state, attempt: agentAddresses.attempt })
    .from(agentAddresses)
    .innerJoin(organizations, eq(organizations.id, agentAddresses.orgId))
    .where(
      and(
        isNull(agentAddresses.inboxId),
        agentAddresses.enabled,
        openOrg,
        onlyOrgs ? inArray(agentAddresses.orgId, onlyOrgs) : undefined,
        or(before("creating", STUCK_MS), before("failed", FAILED_RETRY_MS)),
        // On a domain that isn't working, no inbox can be made.
        sql`(${agentAddresses.domainId} is null or exists (select 1 from ${agentMailDomains}
          where ${agentMailDomains.id} = ${agentAddresses.domainId} and ${agentMailDomains.state} = 'ready'))`,
      ),
    )
    .orderBy(asc(agentAddresses.updatedAt))
    .limit(INBOXES_PER_TURN);
  let asked = 0;
  for (const { id, state, attempt } of due) {
    asked += await db.transaction(async (tx) => {
      // A job that waited long may have saved the inbox since the look above.
      const unmade = and(eq(agentAddresses.id, id), isNull(agentAddresses.inboxId));
      const [still] = await tx.select({ id: agentAddresses.id }).from(agentAddresses).where(unmade).for("update");
      if (!still) return 0;
      if (state === "creating" && attempt + 1 >= ATTEMPTS) {
        await tx.update(agentAddresses).set({ state: "failed", updatedAt: now }).where(unmade);
        return 0;
      }
      // One that failed still reads so while it is tried again.
      await provisionAgain(tx, id, state);
      return 1;
    });
  }
  return asked;
}
