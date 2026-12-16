import { type ApiClient, createRequester, enc } from "@agenteschat/client";
import { authedFetch } from "@/lib/auth";
import { serverUrl } from "@/lib/server";
import { phoneCallsShape } from "./logic";
import type { CallJoin, CallLook, CallPresence, CallStart, CallView, TranscriptItem, VoiceOption } from "./types";

/** The calls routes (`/api/app/organizations/{orgId}/…`, ADR 0297). */
export interface CallsApi {
  available(orgId: string): Promise<{ available: boolean }>;
  live(orgId: string): Promise<CallView[]>;
  /** Who is in a live call now; the call's channel only where I may see it (never a DM). */
  presence(orgId: string): Promise<CallPresence[]>;
  get(orgId: string, callId: string): Promise<CallView>;
  /** Starts the conversation's call, or joins the one already live there. */
  start(orgId: string, channelId: string, clientId: string): Promise<CallStart>;
  token(orgId: string, callId: string): Promise<CallJoin>;
  leave(orgId: string, callId: string): Promise<void>;
  decline(orgId: string, callId: string): Promise<void>;
  activity(orgId: string, callId: string): Promise<void>;
  addAgent(orgId: string, callId: string, agentId: string): Promise<CallView>;
  removeAgent(orgId: string, callId: string, agentId: string): Promise<void>;
  /** Stops an agent speaking for everyone (it still listens and answers in the chat), or lets it speak again. */
  quietAgent(orgId: string, callId: string, agentId: string, quiet: boolean): Promise<unknown>;
  /** Takes a person out of the call (owners and admins). */
  removePerson(orgId: string, callId: string, userId: string): Promise<unknown>;
  /** Turns a person's microphone off for everyone (owners and admins); they turn it back on themselves. */
  mutePerson(orgId: string, callId: string, userId: string): Promise<unknown>;
  transcript(orgId: string, callId: string): Promise<{ items: TranscriptItem[] }>;
  makeTasks(orgId: string, callId: string): Promise<unknown>;
  voices(orgId: string): Promise<VoiceOption[]>;
  /** The address of a voice's short sample (audio), fetched with the session. */
  previewUrl(orgId: string, voiceId: string, lang: string): string;
  /** An agent's voice and how it reacts on camera. */
  setAgentVoice(orgId: string, agentId: string, patch: { voiceId?: string; callLook?: CallLook }): Promise<unknown>;
}

const org = (orgId: string) => `/api/app/organizations/${enc(orgId)}`;

/** The calls over the app's own session. */
function httpCalls(): CallsApi {
  const request = createRequester({ baseUrl: serverUrl(), fetch: (url, init) => authedFetch(url, init) });
  const call = (orgId: string, callId: string) => `${org(orgId)}/calls/${enc(callId)}`;
  return {
    available: (orgId) => request(`${org(orgId)}/calls/available`),
    live: (orgId) => request(`${org(orgId)}/calls/live`),
    presence: (orgId) => request(`${org(orgId)}/calls/presence`),
    get: (orgId, callId) => request(call(orgId, callId)),
    start: (orgId, channelId, clientId) =>
      request(`${org(orgId)}/channels/${enc(channelId)}/call`, { method: "POST", json: { clientId } }),
    token: (orgId, callId) => request(`${call(orgId, callId)}/token`, { method: "POST", json: {} }),
    leave: (orgId, callId) => request(`${call(orgId, callId)}/leave`, { method: "POST", json: {} }),
    decline: (orgId, callId) => request(`${call(orgId, callId)}/decline`, { method: "POST", json: {} }),
    activity: (orgId, callId) => request(`${call(orgId, callId)}/activity`, { method: "POST", json: {} }),
    addAgent: (orgId, callId, agentId) =>
      request(`${call(orgId, callId)}/agents`, { method: "POST", json: { agentId } }),
    removeAgent: (orgId, callId, agentId) =>
      request(`${call(orgId, callId)}/agents/${enc(agentId)}`, { method: "DELETE" }),
    quietAgent: (orgId, callId, agentId, quiet) =>
      request(`${call(orgId, callId)}/agents/${enc(agentId)}/quiet`, { method: "POST", json: { quiet } }),
    removePerson: (orgId, callId, userId) =>
      request(`${call(orgId, callId)}/people/${enc(userId)}`, { method: "DELETE" }),
    mutePerson: (orgId, callId, userId) =>
      request(`${call(orgId, callId)}/people/${enc(userId)}/mute`, { method: "POST", json: {} }),
    transcript: (orgId, callId) => request(`${call(orgId, callId)}/transcript`),
    makeTasks: (orgId, callId) => request(`${call(orgId, callId)}/recap/tasks`, { method: "POST", json: {} }),
    voices: (orgId) => request(`${org(orgId)}/voices`),
    previewUrl: (orgId, voiceId, lang) =>
      `${serverUrl()}${org(orgId)}/voices/${enc(voiceId)}/preview?lang=${enc(lang)}`,
    setAgentVoice: (orgId, agentId, patch) =>
      request(`${org(orgId)}/agents/${enc(agentId)}`, { method: "PATCH", json: patch }),
  };
}

/**
 * The phone's calls: its own requests to the routes. The shared client's `calls` names some of them differently
 * (`inviteAgent`, `voicePreviewUrl`) and has no `setAgentVoice`, so taking it in place of these broke inviting an agent
 * and the voice picker on the phone. A test's fake client with the phone's own names still stands in.
 */
export function callsApiOf(api: ApiClient): CallsApi {
  const shared: unknown = (api as { calls?: unknown }).calls;
  return phoneCallsShape(shared) ? (shared as CallsApi) : httpCalls();
}
