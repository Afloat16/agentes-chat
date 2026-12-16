import { gazeToward } from "@agenteschat/client/lib/call-faces";
import type { CallMember } from "@agenteschat/client/lib/call-store";
import { cameraSceneName } from "@agenteschat/client/lib/camera";
import {
  AgentCamera,
  type AgentState,
  CallTileSky,
  cameraSceneMeta,
  CallTile as KitCallTile,
  playAgentReaction,
} from "@agenteschat/ui";
import { type MouseEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AgentAvatar, PersonAvatar } from "@/components/AgentAvatar";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";
import { openContextMenu } from "@/lib/context-menu";
import { lookOf } from "@/lib/look";
import { useCallState, useCalls } from "./CallProvider";

/** A reaction older than this doesn't play on a camera that shows only now (turned on, scrolled to). */
const REACTION_FRESH_MS = 3000;

/** A small number per agent, so two cameras never move in step. */
const seedOf = (id: string) => {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 997;
  return h / 97;
};

/** A participant's name as the workspace knows it. */
export function useCallName() {
  const { t } = useTranslation();
  const { org } = useOrg();
  const dir = useDirectory(org.id);
  return (kind: "person" | "agent", id: string) =>
    (kind === "agent" ? dir.anyAgent(id)?.name : dir.memberById.get(id)?.name) ?? t("channel.unknownPerson");
}

const FACE_STATE: Record<NonNullable<CallMember["activity"]>, AgentState> = {
  listening: "idle",
  addressed: "idle",
  thinking: "thinking",
  speaking: "writing",
};

/** Where this face looks: toward the tile of whom it looks at, straight out at me, or nowhere. */
function useGaze(self: HTMLElement | null, target: string | null | undefined, myIdentity: string) {
  const [gaze, setGaze] = useState<[number, number] | null>(null);
  useLayoutEffect(() => {
    if (!self || !target) return setGaze(null);
    if (target === myIdentity) return setGaze([0, 0]);
    const other = self
      .closest("[data-call-tiles]")
      ?.querySelector<HTMLElement>(`[data-call-identity="${CSS.escape(target)}"]`);
    setGaze(other ? gazeToward(self.getBoundingClientRect(), other.getBoundingClientRect()) : null);
  }, [self, target, myIdentity]);
  return gaze;
}

export interface CallTileProps {
  member: CallMember;
  /** This device's own tile. */
  me?: boolean;
  /** Waiting for a free voice: "{name} will join in a moment". */
  joining?: boolean;
  /** "January 1": when a capped voice comes back, said in the muted mark's tip. */
  voiceBackOn?: string;
}

/** One person or agent in the call, on the kit's tile: camera or live face, name, an agent's state, muted marks. */
export function CallTile({ member, me = false, joining = false, voiceBackOn = "" }: CallTileProps) {
  const { t } = useTranslation();
  const calls = useCalls();
  const { org, me: account } = useOrg();
  const dir = useDirectory(org.id);
  const name = useCallName()(member.kind, member.id);
  const face = useCallState((s) => s.faces[member.identity]);
  const status = useCallState((s) => s.status);
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const gaze = useGaze(box, face?.gaze, `u:${account.user.id}`);
  const video = useRef<HTMLVideoElement>(null);
  const showVideo = member.kind === "person" && (member.screenOn || member.cameraOn);
  const source = member.screenOn ? "screen" : "camera";
  useEffect(() => {
    const el = video.current;
    if (!showVideo || !el || !calls) return;
    return calls.attachVideo(member.identity, source, el);
  }, [calls, member.identity, showVideo, source]);
  const reactionKey = `call:${member.identity}`;
  const nod = face?.nodKey ?? 0;
  const amp = face?.nodAmp;
  useEffect(() => {
    if (nod > 0) playAgentReaction(reactionKey, "nod", amp);
  }, [nod, amp, reactionKey]);
  const pre = face?.speak === "pre";
  useEffect(() => {
    if (pre) playAgentReaction(reactionKey, "inhale");
  }, [pre, reactionKey]);
  const agent = member.kind === "agent" ? dir.anyAgent(member.id) : undefined;
  const color = lookOf(agent)?.color ?? "sky";
  const speaking = member.speaking || member.activity === "speaking";
  const state = joining
    ? "joining"
    : member.activity === "thinking"
      ? "thinking"
      : member.activity === "speaking"
        ? "speaking"
        : member.kind === "agent"
          ? "listening"
          : undefined;
  // Speaking shows as the ring and listening is the rest state: only what the face can't say gets words.
  const chip = joining
    ? t("call.joiningSoon", { name })
    : state === "thinking"
      ? t("call.chip.thinking")
      : member.screenOn
        ? t("call.sharing", { name: me ? t("call.you") : name })
        : undefined;
  const muted =
    member.voice === "capped"
      ? t("call.capped", { name, date: voiceBackOn })
      : member.kind === "person" && !member.micOn
        ? t("call.micOff")
        : undefined;
  const level = calls?.level(member.identity);
  // An agent's camera is on unless someone turned it off: its room (this call's, else its own) with its face in it.
  const camera = member.kind === "agent" && member.cameraOn && !joining;
  const scene = cameraSceneMeta(member.scene) ?? cameraSceneMeta(agent?.cameraScene);
  const onContextMenu =
    member.kind === "agent" && calls && !joining
      ? (e: MouseEvent) => {
          e.preventDefault();
          openContextMenu(
            e.clientX,
            e.clientY,
            [
              {
                kind: "item",
                id: "call.camera",
                label: member.cameraOn ? t("call.cameraOffFor", { name }) : t("call.cameraOnFor", { name }),
                icon: member.cameraOn ? "cameraOff" : "camera",
                run: () => calls.setAgentCamera(member.id, !member.cameraOn),
              },
            ],
            e.target,
          );
        }
      : undefined;
  return (
    <div ref={setBox} className="call-tile-slot" data-call-identity={member.identity}>
      <KitCallTile
        onContextMenu={onContextMenu}
        name={me ? t("call.you") : name}
        state={state}
        chip={chip}
        speaking={speaking}
        color={member.kind === "agent" ? color : undefined}
        muted={muted}
        dropped={
          status === "reconnecting"
            ? { words: t("call.reconnecting"), trying: true }
            : status === "lost"
              ? { words: t("call.drop.lost"), trying: false }
              : undefined
        }
        backdrop={
          // Under its camera the sky would draw for nobody.
          member.kind === "agent" && !camera ? <CallTileSky color={color} state={state} level={level} /> : undefined
        }
        video={
          showVideo ? (
            <video ref={video} autoPlay playsInline muted />
          ) : camera ? (
            <AgentCamera
              scene={scene?.id ?? "office"}
              color={color}
              eyes={lookOf(agent)?.eyes}
              seed={seedOf(member.id)}
              mode={
                member.activity === "thinking" ? "thinking" : member.activity === "speaking" ? "speaking" : "listening"
              }
              level={level}
              gaze={gaze}
              nodKey={face?.nodKey}
              nodAmp={face?.nodAmp}
              reaction={face?.reaction && Date.now() - face.reaction.at < REACTION_FRESH_MS ? face.reaction : null}
              label={t("call.cameraOf", { name, scene: cameraSceneName(t, scene?.id) })}
            />
          ) : undefined
        }
        face={
          member.kind === "agent" ? (
            <AgentAvatar
              agentId={member.id}
              name={name}
              size="fill"
              framed={false}
              state={joining ? "waiting" : member.activity ? FACE_STATE[member.activity] : "idle"}
              reactionKey={reactionKey}
              level={level}
              gaze={gaze}
              expression={face && face.happyUntil > Date.now() ? "happy" : undefined}
            />
          ) : (
            <PersonAvatar id={member.id} name={name} size="fill" />
          )
        }
      />
    </div>
  );
}
