import type { QueryClient } from "@tanstack/react-query";
import { callRecapOf } from "../lib/call-card";
import { callKeys } from "./queries";
import {
  CALL_CHANNEL_EVENTS,
  CALL_MEDIA,
  CALL_RECAP_UPDATED,
  CALL_RING_ENDED,
  CALL_RINGING,
  CALL_ROOM,
  CALLS_CHANGED,
  type CallMediaList,
  type CallRecapCard,
  type CallRinging,
  type CallRoomEvent,
  type CallView,
} from "./types";

const CHANNEL = new Set<string>(CALL_CHANNEL_EVENTS);

/**
 * A call event from the realtime socket (ADR 0297): `call.started|updated|ended` on a conversation, and the org's
 * id-free `calls.changed`, ask the call lists again. True when it was one. The web and the phone call it with every
 * channel and org event, like `applyLiveEvent`; the call session reads its own room from the media server.
 */
export function applyCallEvent(qc: QueryClient, orgId: string, event: { type: string }): boolean {
  if (event.type === CALLS_CHANGED) {
    void qc.invalidateQueries({ queryKey: callKeys.live(orgId) });
    return true;
  }
  if (!CHANNEL.has(event.type)) return false;
  const call = (event as { call?: CallView }).call;
  if (!call || typeof call.id !== "string") {
    void qc.invalidateQueries({ queryKey: callKeys.live(orgId) });
    return true;
  }
  // The whole call comes with it: the list and the call's own row take it as is.
  qc.setQueryData<CallView[]>(callKeys.live(orgId), (list) => {
    if (!list) return list;
    const rest = list.filter((c) => c.id !== call.id);
    return call.state === "live" ? [...rest, call] : rest;
  });
  qc.setQueryData(callKeys.one(orgId, call.id), call);
  return true;
}

/** `call_recap.updated`: a recap card's new state (its items became tasks), for the message's cached meta. */
export function callRecapUpdateOf(event: {
  type: string;
}): { channelId: string; messageId: string; recap: CallRecapCard } | null {
  if (event.type !== CALL_RECAP_UPDATED) return null;
  const e = event as { channelId?: unknown; messageId?: unknown; recap?: unknown };
  if (typeof e.channelId !== "string" || typeof e.messageId !== "string") return null;
  const recap = callRecapOf({ callRecap: e.recap });
  return recap ? { channelId: e.channelId, messageId: e.messageId, recap } : null;
}

/** `call.ringing` for me: who calls, from where (null for any other event). */
export function callRingingOf(event: { type: string }): CallRinging | null {
  if (event.type !== CALL_RINGING) return null;
  const e = event as Partial<CallRinging>;
  const from = e.from;
  if (typeof e.callId !== "string" || typeof e.channelId !== "string") return null;
  if (!from || (from.kind !== "person" && from.kind !== "agent") || typeof from.id !== "string") return null;
  return { callId: e.callId, channelId: e.channelId, from: { kind: from.kind, id: from.id } };
}

/** `call.ring_ended`: the call that stopped ringing me (answered elsewhere, declined, or the caller gave up). */
export function callRingEndedOf(event: { type: string }): string | null {
  if (event.type !== CALL_RING_ENDED) return null;
  const callId = (event as { callId?: unknown }).callId;
  return typeof callId === "string" ? callId : null;
}

/** `call.media` for this call: its media list (null for any other event or call). */
export function callMediaOf(event: { type: string }, callId: string): CallMediaList | null {
  const e = event as { type: string; callId?: unknown; list?: Partial<CallMediaList> };
  if (e.type !== CALL_MEDIA || e.callId !== callId || !e.list) return null;
  const { version, members, tracks } = e.list;
  if (typeof version !== "number" || !Array.isArray(members) || !Array.isArray(tracks)) return null;
  return { version, members, tracks };
}

/** `call.room` for this call: agents' faces, captions and activity, still to be read one by one. */
export function callRoomOf(event: { type: string }, callId: string): CallRoomEvent[] | null {
  const e = event as { type: string; callId?: unknown; events?: unknown };
  if (e.type !== CALL_ROOM || e.callId !== callId || !Array.isArray(e.events)) return null;
  return e.events as CallRoomEvent[];
}

/** `call.ended` of this call on its conversation's topic: the media server may not say so to the device itself. */
export function callEndedIn(event: unknown, callId: string): boolean {
  if (!event || typeof event !== "object") return false;
  const e = event as { type?: unknown; call?: { id?: unknown } };
  return e.type === "call.ended" && e.call?.id === callId;
}
