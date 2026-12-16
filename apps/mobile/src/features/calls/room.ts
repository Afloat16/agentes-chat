import { registerGlobals } from "@livekit/react-native";
import {
  DisconnectReason,
  type LocalParticipant,
  type Participant,
  type RemoteParticipant,
  Room,
  RoomEvent,
  Track,
  type VideoTrack,
} from "livekit-client";
import { routeToSpeaker, startCallAudioSession, stopCallAudioSession } from "./audio-route";
import type { RoomMember } from "./logic";

/**
 * The call's room on the media server (ADR 0297), through its audio and video library. Loaded only when a call starts
 * (`session.ts` requires it then), so a phone that never calls never sets the library up. Everything the screens need
 * leaves here as plain values (`RoomMember`) and video tracks.
 */

registerGlobals();

export interface RoomHandlers {
  onMembers: (members: RoomMember[]) => void;
  onLocalSpeech: () => void;
  onData: (topic: string, from: string, text: string) => void;
  /**
   * Past the library's own retries the room is `lost` (worth a rejoin) or `gone` (deleted or closed: the call may have
   * ended). `ended`: this person was removed, or joined elsewhere.
   */
  onStatus: (status: "connected" | "reconnecting" | "lost" | "gone" | "ended") => void;
}

/** A camera to draw: a track for the room's own view, or a stream's address for a plain video view. */
export type VideoSource = { track: VideoTrack } | { streamURL: string };

export interface RoomControl {
  setMic(on: boolean): Promise<void>;
  setCamera(on: boolean): Promise<void>;
  setSpeaker(on: boolean): Promise<void>;
  /** A person's camera, or this phone's own. */
  videoOf(identity: string): VideoSource | null;
  /** A tile shows this person's camera at `width`; the returned function says it no longer does. */
  watch(identity: string, width: number): () => void;
  disconnect(): Promise<void>;
}

const memberOf = (p: Participant): RoomMember => ({
  identity: p.identity,
  speaking: p.isSpeaking,
  mic: p.isMicrophoneEnabled,
  camera: p.isCameraEnabled,
  attributes: p.attributes,
});

const decoder = new TextDecoder();

/** `mic`: whether this person allowed the microphone. Refused, the call is listen-only and never asks for it. */
export async function connectRoom(url: string, token: string, mic: boolean, h: RoomHandlers): Promise<RoomControl> {
  await startCallAudioSession();
  const room = new Room({ adaptiveStream: true, dynacast: true });
  const all = (): Participant[] => [room.localParticipant, ...room.remoteParticipants.values()];
  const members = () => h.onMembers(all().map(memberOf));
  for (const event of [
    RoomEvent.ParticipantConnected,
    RoomEvent.ParticipantDisconnected,
    RoomEvent.ActiveSpeakersChanged,
    RoomEvent.ParticipantAttributesChanged,
    RoomEvent.TrackSubscribed,
    RoomEvent.TrackUnsubscribed,
    RoomEvent.TrackMuted,
    RoomEvent.TrackUnmuted,
    RoomEvent.LocalTrackPublished,
    RoomEvent.LocalTrackUnpublished,
  ])
    room.on(event, members);
  room.on(RoomEvent.ActiveSpeakersChanged, (speakers: Participant[]) => {
    if (speakers.some((s) => s.identity === room.localParticipant.identity)) h.onLocalSpeech();
  });
  room.on(
    RoomEvent.DataReceived,
    (payload: Uint8Array, participant?: RemoteParticipant, _kind?: unknown, topic?: string) => {
      if (!participant || !topic) return;
      h.onData(topic, participant.identity, decoder.decode(payload));
    },
  );
  room.on(RoomEvent.Reconnecting, () => h.onStatus("reconnecting"));
  room.on(RoomEvent.Reconnected, () => {
    h.onStatus("connected");
    members();
  });
  room.on(RoomEvent.Disconnected, (reason?: DisconnectReason) => {
    void stopCallAudioSession();
    h.onStatus(
      reason === DisconnectReason.PARTICIPANT_REMOVED || reason === DisconnectReason.DUPLICATE_IDENTITY
        ? "ended"
        : reason === DisconnectReason.ROOM_DELETED || reason === DisconnectReason.ROOM_CLOSED
          ? "gone"
          : "lost",
    );
  });
  await room.connect(url, token);
  if (mic) await room.localParticipant.setMicrophoneEnabled(true);
  h.onStatus("connected");
  members();
  const cameraOf = (p: LocalParticipant | RemoteParticipant | undefined) =>
    (p?.getTrackPublication(Track.Source.Camera)?.videoTrack as VideoTrack | undefined) ?? null;
  return {
    setMic: async (on) => {
      await room.localParticipant.setMicrophoneEnabled(on);
      members();
    },
    setCamera: async (on) => {
      await room.localParticipant.setCameraEnabled(on);
      members();
    },
    setSpeaker: routeToSpeaker,
    videoOf: (identity) => {
      const track =
        identity === room.localParticipant.identity
          ? cameraOf(room.localParticipant)
          : cameraOf(room.remoteParticipants.get(identity));
      return track ? { track } : null;
    },
    // The room subscribes to cameras by itself, sized by the views it sees.
    watch: () => () => undefined,
    disconnect: async () => {
      await room.disconnect();
      await stopCallAudioSession();
    },
  };
}
