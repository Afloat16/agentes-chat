/**
 * Test fake: the agents' own email (ADR 0333), same shapes as the server's `…/agents/{id}/email*` and `…/email`
 * routes. A workspace has it once `on()` gave it the domain; until then every read is the server's 404.
 */
import type {
  AgentEmailConversation,
  AgentEmailSettings,
  AgentEmailThread,
  ApiClient,
  WorkspaceEmail,
} from "@agenteschat/client";
import { ApiError } from "@agenteschat/client";
import { clone } from "./context";

export const EMAIL_DOMAIN = "agents.example.com";

export interface FakeAgentEmail {
  client: NonNullable<ApiClient["agentEmail"]>;
  /** What `GET /me` says of it (`OrgSummary.agentMail`); undefined while off. */
  org: { domain: string; suffix: string | null; newAgents: boolean } | undefined;
  /** Turns the feature on, with an address for each agent there is. */
  on(suffix?: string): void;
  settings: Map<string, AgentEmailSettings>;
  threads: Map<string, AgentEmailThread[]>;
  conversations: Map<string, AgentEmailConversation>;
  notice: "plan" | "workspace_paused" | null;
  /** The address a new agent gets, as the server gives it. */
  add(agent: { id: string; handle: string }, enabled?: boolean): void;
}

/** The server's own check: an address, or `@domain` (its `@` may be left out). */
const RULE = /^(?:[^\s@]+)?@?[^\s@]+\.[^\s@.]+$/;

export function createFakeAgentEmail(
  log: (method: string, ...args: unknown[]) => void,
  agents: () => { id: string; handle: string; canEdit?: boolean }[],
): FakeAgentEmail {
  const off = () => new ApiError(404, "agent_mail.off", "Agents have no email on this server");
  const org = () => {
    if (!fake.org) throw off();
    return fake.org;
  };
  const settingsOf = (agentId: string) => {
    org();
    const agent = agents().find((a) => a.id === agentId);
    const found = fake.settings.get(agentId);
    if (!agent || !found) throw new ApiError(404, "not_found", "Agent not found");
    if (agent.canEdit === false)
      throw new ApiError(403, "agent_mail.not_allowed", "Only who edits the agent reads and sets its email");
    return found;
  };
  const workspace = (): WorkspaceEmail => ({
    ...org(),
    agents: agents().flatMap((a) => {
      const s = fake.settings.get(a.id);
      return s ? [{ agentId: a.id, address: s.address, enabled: s.enabled, state: s.state }] : [];
    }),
  });
  const turn = (s: AgentEmailSettings, enabled: boolean) =>
    Object.assign(s, { enabled, state: enabled ? "on" : "off" });

  const fake: FakeAgentEmail = {
    org: undefined,
    settings: new Map(),
    threads: new Map(),
    conversations: new Map(),
    notice: null,
    on(suffix = `@acme.${EMAIL_DOMAIN}`) {
      fake.org = { domain: EMAIL_DOMAIN, suffix, newAgents: true };
      for (const agent of agents()) fake.add(agent);
    },
    add(agent, enabled = fake.org?.newAgents ?? true) {
      if (!fake.org) return;
      fake.settings.set(agent.id, {
        address: `${agent.handle}${fake.org.suffix ?? `@${EMAIL_DOMAIN}`}`,
        enabled,
        state: enabled ? "on" : "off",
        writers: "anyone",
        writerRules: [],
      });
    },
    client: {
      list: async (orgId, agentId, query = {}) => {
        log("agentEmail.list", orgId, agentId, query);
        settingsOf(agentId);
        const all = fake.threads.get(agentId) ?? [];
        const q = query.q?.toLowerCase();
        return clone({
          threads: all.filter(
            (t) =>
              (!query.filter || query.filter === "all" || t.state === query.filter) &&
              (!q || `${t.name} ${t.address} ${t.subject} ${t.snippet}`.toLowerCase().includes(q)),
          ),
          counts: {
            waiting: all.filter((t) => t.state === "waiting").length,
            held: all.filter((t) => t.state === "held").length,
          },
          nextCursor: null,
          notice: fake.notice,
        });
      },
      thread: async (orgId, agentId, threadId) => {
        log("agentEmail.thread", orgId, agentId, threadId);
        settingsOf(agentId);
        const found = fake.conversations.get(threadId);
        if (!found) throw new ApiError(404, "agent_mail.thread_not_found", "Email conversation not found");
        return clone(found);
      },
      settings: async (orgId, agentId) => {
        log("agentEmail.settings", orgId, agentId);
        return clone(settingsOf(agentId));
      },
      update: async (orgId, agentId, input) => {
        log("agentEmail.update", orgId, agentId, input);
        const s = settingsOf(agentId);
        const wrong = input.writerRules?.find((entry) => !RULE.test(entry.trim()));
        if (wrong !== undefined)
          throw new ApiError(422, "agent_mail.rule", `Not an address or @domain: ${wrong}`, { entry: wrong });
        if (input.enabled !== undefined) turn(s, input.enabled);
        if (input.writers) s.writers = input.writers;
        if (input.writerRules) s.writerRules = input.writerRules.map((entry) => entry.trim().toLowerCase());
        return clone(s);
      },
      workspace: async (orgId) => {
        log("agentEmail.workspace", orgId);
        return clone(workspace());
      },
      updateWorkspace: async (orgId, input) => {
        log("agentEmail.updateWorkspace", orgId, input);
        const now = org();
        if (input.newAgents !== undefined) now.newAgents = input.newAgents;
        if (input.enabled !== undefined)
          for (const [agentId, s] of fake.settings)
            if (input.agentIds === "all" || input.agentIds?.includes(agentId)) turn(s, input.enabled);
        return clone(workspace());
      },
    },
  };
  return fake;
}
