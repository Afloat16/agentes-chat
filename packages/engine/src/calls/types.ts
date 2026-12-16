/** Shapes of calls (ADR 0298) shared by the engine, the routes, the voice bridge and the apps' mirrors. */

import type { CallMediaList } from "@agenteschat/adapters";

export type CallKind = "dm" | "channel";
export type CallParticipantState = "ringing" | "joining" | "in" | "left" | "declined" | "missed";
export type CallEndReason = "empty" | "idle" | "service" | "deleted" | "stale";
export type CallVoice = "on" | "capped";

export type CallParticipantView = {
  kind: "person" | "agent";
  id: string;
  state: CallParticipantState;
  /** Agents only: `capped` once the workspace's voice time for the month is used up. */
  voice: CallVoice | null;
};

export type CallView = {
  id: string;
  channelId: string;
  kind: CallKind;
  state: "live" | "ended";
  startedAt: string;
  endedAt: string | null;
  endReason: CallEndReason | null;
  participants: CallParticipantView[];
};

/** Someone in a live call; `channelId` only for a channel the asker reads (a DM is never named). */
export type CallPresence = { kind: "person" | "agent"; id: string; channelId: string | null };

export type {
  CallJoin,
  CallMediaList,
  CallTrack,
  IceServer,
  Layer,
  MediaRequest,
  MediaResponse,
  Sdp,
  TrackName,
} from "@agenteschat/adapters";

/** An agent's face moving, as each device draws it. Mirrors `FaceEvent` in packages/client/src/lib/call-faces.ts. */
export type CallFace =
  | { k: "gaze"; to: string | null }
  | { k: "nod"; amp: number }
  | { k: "speak"; p: "pre" | "start" | "end" }
  | { k: "expr"; e: "happy"; ms: number };

/** A line of live captions. Mirrors `Caption` in packages/client/src/lib/call-faces.ts. */
export type CallCaption = { id: string; speaker: string; text: string; final: boolean; lang: string | null };

/** What an agent in the call shows the people in it, live and never stored (`call.room`). `from`: `a:<agentId>`. */
export type CallRoomEvent =
  | { from: string; kind: "face"; face: CallFace }
  | { from: string; kind: "caption"; caption: CallCaption }
  | { from: string; kind: "activity"; activity: "listening" | "addressed" | "thinking" | "speaking" };

export type CallOwner = { kind: "person" | "agent"; id: string };

/** `meta.callRecap` on the recap message the right hand posts in the call's channel when an agent took part. */
export type CallRecapCard = {
  v: 1;
  callId: string;
  title: string;
  startedAt: string;
  endedAt: string;
  durationMs: number;
  participants: { kind: "person" | "agent"; id: string; name: string }[];
  actionItems: { id: string; text: string; owner: CallOwner | null; due: string | null; taskNumber: number | null }[];
  decisions: string[];
  sections: { title: string; text: string; atMs: number | null }[];
  words: number;
  /** writing: posted as the call ended, its job still summing up; failed: the job gave up, the transcript stays. */
  state: "writing" | "posted" | "tasks_made" | "failed";
};

export type CallUtteranceView = {
  speaker: string;
  kind: "person" | "agent";
  id: string;
  startMs: number;
  endMs: number;
  text: string;
  lang: string | null;
};

/** What the voice service reports to core (`POST /api/voice/v1/events`); each one is safe to send twice. */
export type VoiceEvent =
  | { id: string; type: "participant"; callId: string; identity: string; joined: boolean; at: string }
  | {
      id: string;
      type: "agent_state";
      callId: string;
      agentId: string;
      state: "joining" | "joined" | "left";
      voice: CallVoice;
    }
  | { id: string; type: "activity"; callId: string; at: string }
  | {
      id: string;
      type: "utterances";
      callId: string;
      items: { speaker: string; startMs: number; endMs: number; text: string; lang: string | null }[];
    }
  | { id: string; type: "transcript_closed"; callId: string }
  /** The call's media list changed (`sfu` calls): passed on to the people in it, never stored. */
  | { id: string; type: "media"; callId: string; list: CallMediaList }
  | { id: string; type: "room_finished"; callId: string }
  | {
      /** A UUID: the usage row's own id, so a batch sent again writes it once. */
      id: string;
      type: "speech";
      callId: string;
      agentId: string;
      /** A hosted voice's provider and model: the service's own names. */
      provider: string;
      model: string;
      characters: number;
      costNanoUsd: number;
    };
