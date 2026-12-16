import { handValue } from "@agenteschat/client/lib/call-room";
import { AndroidAudioTypePresets, AudioSession, registerGlobals } from "@livekit/react-native";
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
import { Platform } from "react-native";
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
   * ended). `removed`: the media server let this device go (taken out, or for this person's newer device); `moved`: the
   * newer device took the seat. `ended`: the call is over for this device.
   */
  onStatus: (status: "connected" | "reconnecting" | "lost" | "gone" | "ended" | "removed" | "moved") => void;
  /** My microphone went off: I turned it off, or an owner or admin did for everyone. */
  onMicOff: () => void;
}

export interface RoomControl {
  setMic(on: boolean): Promise<void>;
  setCamera(on: boolean): Promise<void>;
  setSpeaker(on: boolean): Promise<void>;
  /** A person's camera, or this phone's own. */
  videoOf(identity: string): VideoTrack | null;
  /** How loud someone plays on this phone only (0: "Mute for me"). */
  setVolume(identity: string, volume: number): void;
  /** Raises or lowers my hand for everyone in the call. */
  setHand(up: boolean): Promise<void>;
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
  await AudioSession.configureAudio({
    android: {
      preferredOutputList: ["bluetooth", "headset", "speaker", "earpiece"],
      audioTypeOptions: AndroidAudioTypePresets.communication,
    },
    ios: { defaultOutput: "speaker" },
  });
  await AudioSession.startAudioSession();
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
  room.on(RoomEvent.TrackMuted, (pub: { source?: Track.Source }, p: Participant) => {
    if (p === room.localParticipant && pub.source === Track.Source.Microphone) h.onMicOff();
  });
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
    void AudioSession.stopAudioSession();
    // Taken out or let go for this person's newer device: the session reads the call to tell which. A media server left
    // to itself swaps two sessions under one identity, which is always the other device.
    if (reason === DisconnectReason.PARTICIPANT_REMOVED) h.onStatus("removed");
    else if (reason === DisconnectReason.DUPLICATE_IDENTITY) h.onStatus("moved");
    else
      h.onStatus(reason === DisconnectReason.ROOM_DELETED || reason === DisconnectReason.ROOM_CLOSED ? "gone" : "lost");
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
    setSpeaker: async (on) => {
      if (Platform.OS === "ios") {
        await AudioSession.setAppleAudioConfiguration({
          audioCategory: "playAndRecord",
          audioCategoryOptions: on ? ["allowBluetooth", "defaultToSpeaker"] : ["allowBluetooth"],
          audioMode: "voiceChat",
        });
        return;
      }
      await AudioSession.selectAudioOutput(on ? "speaker" : "earpiece");
    },
    videoOf: (identity) =>
      identity === room.localParticipant.identity
        ? cameraOf(room.localParticipant)
        : cameraOf(room.remoteParticipants.get(identity)),
    setVolume: (identity, volume) => room.remoteParticipants.get(identity)?.setVolume(volume),
    setHand: async (up) => {
      await room.localParticipant.setAttributes({ hand: handValue(up, Date.now()) });
      members();
    },
    disconnect: async () => {
      await room.disconnect();
      await AudioSession.stopAudioSession();
    },
  };
}
