import {
  ApiError,
  applyCallEvent,
  type CallRinging,
  callKeys,
  callRingEndedOf,
  callRingingOf,
  useApi,
  useCallsAvailable,
} from "@agenteschat/client";
import type { CallBackground } from "@agenteschat/client/lib/call-backgrounds";
import { applyFaceEvent, FACE_IDLE } from "@agenteschat/client/lib/call-faces";
import {
  CALL_ACTIVITY_EVERY_MS,
  type CallIdleState,
  callIdleActivity,
  callIdleNextCheck,
  callIdlePeople,
  callIdleStage,
  callIdleStart,
} from "@agenteschat/client/lib/call-idle";
import { HAND_SPEECH_MS, handComesDown, mySpeechCaptioned, takenOut } from "@agenteschat/client/lib/call-room";
import {
  callSoundsBetween,
  RING_BACK_FIRST_MS,
  RING_EVERY_MS,
  RING_GIVE_UP_MS,
  ringsBack,
} from "@agenteschat/client/lib/call-sounds";
import {
  CALL_IDLE_SNAPSHOT,
  type CallProblem,
  type CallSnapshot,
  type CallStore,
  createCallStore,
  peopleIn,
  useCallSnapshot,
  withCaption,
  withMembers,
} from "@agenteschat/client/lib/call-store";
import { playSound } from "@agenteschat/client/lib/sounds";
import { stopVoicePlayback } from "@agenteschat/ui";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { holdReload } from "@/lib/app-version";
import { useToast } from "@/lib/toast";
import { useRealtimeConnection } from "@/realtime/context";
import { type CallMedia, CallMediaContext, CallMediaError, saveBackground } from "./media";
import "./calls.css";

export interface CallsValue {
  store: CallStore;
  /** Calls show in this workspace (the server says so; rechecked every minute). */
  available: boolean;
  /** Starts the conversation's call, or joins the one going on there. */
  start(channelId: string): Promise<void>;
  leave(reason?: "left" | "idle"): void;
  toggleMic(): void;
  toggleCamera(): void;
  toggleScreen(): void;
  toggleCaptions(): void;
  /** Raises or lowers my hand for everyone in the call. */
  toggleHand(): void;
  /** Turns someone down on this device only ("Mute for me"), or back up. */
  silence(identity: string, on: boolean): void;
  /** Kept on this device for the next calls; refused (thrown) where the browser can't cut a person out. */
  setBackground(background: CallBackground): Promise<void>;
  setExpanded(expanded: boolean): void;
  /** "Stay" on Still here?, or any tap in the call: it isn't idle. */
  stay(): void;
  retryMic(): void;
  clearEnded(): void;
  /** A call ringing me now, if any. */
  ringing: CallRinging | null;
  decline(): void;
  answer(): Promise<void>;
  /** Shows a participant's camera or screen (from the room), or nothing yet. */
  attachVideo(identity: string, source: "camera" | "screen", el: HTMLVideoElement): () => void;
  level(identity: string): { current: number };
  /** Conversations on screen now that show their call (the small window shows only away from them). */
  shown: string[];
  /** A conversation's call is on screen until the returned cleanup. */
  markShown(channelId: string): () => void;
}

const CallsContext = createContext<CallsValue | null>(null);

/** The calls of this tab, or null outside a workspace (and in tests that mount a page alone). */
export const useCalls = () => useContext(CallsContext);

const IDLE_STORE = createCallStore();

/** A slice of this tab's call (the idle snapshot outside a workspace). */
export function useCallState<T>(select: (s: CallSnapshot) => T): T {
  return useCallSnapshot(useCalls()?.store ?? IDLE_STORE, select);
}

/** Whether this tab is in a call: the voice-note recorder steps aside meanwhile (one owner of the mic). */
export const useInCall = () => useCallState((s) => s.callId !== null);

const problemOf = (error: unknown): CallProblem =>
  error instanceof CallMediaError
    ? error.problem
    : error instanceof ApiError && error.code === "call.unavailable"
      ? "unavailable"
      : error instanceof ApiError && error.code === "call.service_down"
        ? "service"
        : "connect";

const ZERO = { current: 0 };
const tabId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Math.random());

/**
 * One call at a time for the whole tab (ADR 0297): the room, my mic, camera and screen, the roster, faces, captions,
 * idle auto-end, and calls ringing me. Screens read `store` and call the actions; the media code loads only when a
 * call starts (`connect`, which tests and stories replace).
 */
export function CallProvider({ orgId, children }: { orgId: string; children: ReactNode }) {
  const connect = useContext(CallMediaContext);
  const api = useApi();
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const connection = useRealtimeConnection();
  const available = useCallsAvailable(orgId);
  const store = useMemo(() => createCallStore(), []);
  const media = useRef<CallMedia | null>(null);
  const idle = useRef<CallIdleState>(callIdleStart(Date.now()));
  const lastPosted = useRef(0);
  const clientId = useMemo(tabId, []);
  const me = `u:${useOrg().me.user.id}`;
  const [ringing, setRinging] = useState<CallRinging | null>(null);
  const [shown, setShown] = useState<string[]>([]);
  const markShown = useCallback((channelId: string) => {
    setShown((list) => [...list, channelId]);
    return () =>
      setShown((list) => {
        const i = list.indexOf(channelId);
        return i < 0 ? list : [...list.slice(0, i), ...list.slice(i + 1)];
      });
  }, []);

  const postActivity = useCallback(
    (force = false) => {
      const { callId, orgId: callOrg } = store.get();
      const now = Date.now();
      if (!callId || (!force && now - lastPosted.current < CALL_ACTIVITY_EVERY_MS)) return;
      lastPosted.current = now;
      void api.calls.activity(callOrg ?? orgId, callId).catch(() => {});
    },
    [api, orgId, store],
  );

  const finish = useCallback(
    (ended: CallSnapshot["ended"]) => {
      media.current?.disconnect();
      media.current = null;
      const { channelId } = store.get();
      store.set({ ...CALL_IDLE_SNAPSHOT, channelId: ended ? channelId : null, ended });
      void qc.invalidateQueries({ queryKey: callKeys.live(orgId) });
    },
    [orgId, qc, store],
  );

  const leave = useCallback(
    (reason: "left" | "idle" = "left") => {
      // The call's own workspace: the person may have switched to another one since it started.
      const { callId, orgId: callOrg } = store.get();
      if (callId) void api.calls.leave(callOrg ?? orgId, callId).catch(() => {});
      finish(reason);
    },
    [api, finish, orgId, store],
  );

  const start = useCallback(
    async (channelId: string) => {
      const now = store.get();
      if (now.callId && now.channelId === channelId) {
        store.set({ expanded: true });
        return;
      }
      if (now.callId) leave();
      stopVoicePlayback();
      store.set({ ...CALL_IDLE_SNAPSHOT, orgId, channelId, status: "connecting" });
      try {
        const { call, join } = await api.calls.start(orgId, channelId, clientId);
        if (store.get().channelId !== channelId) {
          // Left (or moved to another call) while this one was starting.
          void api.calls.leave(orgId, call.id).catch(() => {});
          return;
        }
        store.set({ callId: call.id, kind: call.kind, startedAt: call.startedAt });
        idle.current = callIdleStart(Date.now());
        const handle = await connect(join, {
          on: {
            members: (members) => {
              store.set((s) => withMembers(s, members, me, Date.now()));
              // Someone who left and came back is a new participant in the room, at full volume again.
              for (const identity of store.get().silenced) media.current?.setVolume(identity, 0);
            },
            face: (identity, event) =>
              store.set((s) => ({
                faces: { ...s.faces, [identity]: applyFaceEvent(s.faces[identity] ?? FACE_IDLE, event, Date.now()) },
              })),
            caption: (caption) =>
              store.set((s) => ({
                captions: withCaption(s.captions, caption),
                mySpeech: caption.speaker === me ? mySpeechCaptioned(s.mySpeech, Date.now()) : s.mySpeech,
              })),
            status: (status) => {
              if (status === "ended" || status === "moved") finish(status);
              else if (status === "removed") {
                // The same drop when someone takes me out and when my newer device takes the seat: the call tells which.
                const settle = (why: "removed" | "moved" | "ended") => store.get().callId === call.id && finish(why);
                void api.calls.get(orgId, call.id).then(
                  (now) => settle(takenOut(now, me) ? "removed" : "moved"),
                  () => settle("ended"),
                );
              } else store.set({ status });
            },
            speaking: () => {
              idle.current = callIdleActivity(idle.current, Date.now());
              if (store.get().idle !== "active") store.set({ idle: "active" });
              postActivity();
            },
            micOff: () => store.set({ micOn: false }),
            backgroundFailed: () => toast.show(t("call.background.failed"), "error"),
          },
        });
        if (store.get().channelId !== channelId) {
          handle.disconnect();
          return;
        }
        media.current = handle;
        store.set({ status: "connected" });
        void qc.invalidateQueries({ queryKey: callKeys.live(orgId) });
        await handle.setMic(true).catch((error) => store.set({ micOn: false, problem: problemOf(error) }));
      } catch (error) {
        media.current?.disconnect();
        media.current = null;
        // Started on the server but never connected here: leave it, or it rings and holds a seat for nobody.
        const started = store.get().callId;
        if (started && store.get().channelId === channelId) void api.calls.leave(orgId, started).catch(() => {});
        store.set({ status: "idle", callId: null, problem: problemOf(error) });
      }
    },
    [api, clientId, connect, finish, leave, me, orgId, postActivity, qc, store, t, toast],
  );

  // Holds the tab on its version while in a call: an update's reload would drop it.
  const callId = useCallSnapshot(store, (s) => s.callId);
  useEffect(() => (callId ? holdReload() : undefined), [callId]);
  // Signing out or leaving the workspace's pages ends the call here: never a microphone left on with no screen.
  const leaveRef = useRef(leave);
  leaveRef.current = leave;
  useEffect(
    () => () => {
      const now = store.get();
      if (now.callId || now.status === "connecting") leaveRef.current();
    },
    [store],
  );

  // Idle auto-end: alone and quiet, "Still here?" at 4 minutes, leaving at 5.
  const stage = useCallSnapshot(store, (s) => s.idle);
  const people = useCallSnapshot(store, peopleIn);
  useEffect(() => {
    if (!callId) return;
    idle.current = callIdlePeople(idle.current, people, Date.now());
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      const now = Date.now();
      const next = callIdleStage(idle.current, now);
      if (next !== store.get().idle) store.set({ idle: next });
      if (next === "leave") return leave("idle");
      const wait = callIdleNextCheck(idle.current, now);
      timer = setTimeout(check, wait === null ? 15_000 : Math.max(250, Math.min(wait, 15_000)));
    };
    check();
    return () => clearTimeout(timer);
  }, [callId, leave, store, people]);
  useEffect(() => {
    if (stage === "prompt") playSound("attention");
  }, [stage]);

  // The call's sounds: in, out, and who came or went. In a DM I called, the caller's ring until someone comes.
  const [ringingBack, setRingingBack] = useState(false);
  useEffect(() => {
    let prev = store.get();
    let met = false;
    return store.subscribe(() => {
      const next = store.get();
      if (next.callId !== prev.callId) met = false;
      if (next.members.some((m) => m.identity !== me)) met = true;
      setRingingBack(!met && ringsBack(next.kind, next, me));
      for (const sound of callSoundsBetween(prev, next, me)) playSound(sound);
      prev = next;
    });
  }, [me, store]);
  useEffect(() => {
    if (!ringingBack) return;
    const ring = () => playSound("ringBack");
    // After the call's start, never over it.
    const first = setTimeout(ring, RING_BACK_FIRST_MS);
    const timer = setInterval(ring, RING_EVERY_MS);
    const giveUp = setTimeout(() => clearInterval(timer), RING_GIVE_UP_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      clearTimeout(giveUp);
    };
  }, [ringingBack]);

  // My raised hand comes down once I have the floor: speaking for a moment after raising it.
  const myHand = useCallSnapshot(store, (s) => s.members.find((m) => m.identity === me)?.hand ?? null);
  const mySpeechSince = useCallSnapshot(store, (s) => (s.mySpeech.speaking ? s.mySpeech.since : null));
  useEffect(() => {
    if (myHand === null || mySpeechSince === null || mySpeechSince < myHand) return;
    const timer = setTimeout(
      () => {
        if (handComesDown(myHand, mySpeechSince, Date.now())) void media.current?.setHand(false).catch(() => {});
      },
      Math.max(0, mySpeechSince + HAND_SPEECH_MS - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [myHand, mySpeechSince]);

  const stay = useCallback(() => {
    idle.current = callIdleActivity(idle.current, Date.now());
    store.set({ idle: "active" });
    postActivity(true);
  }, [postActivity, store]);

  // Calls ringing me, and the workspace's id-free `calls.changed` for the sidebar's rosters.
  useEffect(() => {
    if (!connection) return;
    return connection.onUserEvent((event) => {
      applyCallEvent(qc, orgId, event);
      const ring = callRingingOf(event);
      if (ring && ring.callId !== store.get().callId) setRinging(ring);
      const ended = callRingEndedOf(event);
      if (ended) setRinging((r) => (r?.callId === ended ? null : r));
    });
  }, [connection, orgId, qc, store]);
  useEffect(() => {
    if (!ringing) return;
    playSound("ring");
    const timer = setInterval(() => playSound("ring"), RING_EVERY_MS);
    const giveUp = setTimeout(() => setRinging(null), RING_GIVE_UP_MS);
    return () => {
      clearInterval(timer);
      clearTimeout(giveUp);
    };
  }, [ringing]);

  const toggle = useCallback(
    (key: "micOn" | "cameraOn" | "screenOn", run: (m: CallMedia, on: boolean) => Promise<void>) => {
      const m = media.current;
      if (!m) return;
      const next = !store.get()[key];
      store.set({ [key]: next });
      run(m, next).catch((error) => {
        const problem = problemOf(error);
        store.set({ [key]: false, problem: key === "micOn" && problem === "mic_blocked" ? problem : null });
      });
    },
    [store],
  );

  const value = useMemo<CallsValue>(
    () => ({
      store,
      available,
      start,
      leave,
      toggleMic: () => {
        if (media.current) playSound(store.get().micOn ? "mute" : "unmute");
        toggle("micOn", (m, on) => m.setMic(on));
      },
      toggleCamera: () => toggle("cameraOn", (m, on) => m.setCamera(on)),
      toggleScreen: () => toggle("screenOn", (m, on) => m.setScreen(on)),
      toggleCaptions: () => store.set((s) => ({ captionsOn: !s.captionsOn })),
      toggleHand: () => {
        const up = store.get().members.find((m) => m.identity === me)?.hand != null;
        void media.current?.setHand(!up).catch(() => {});
      },
      silence: (identity, on) => {
        media.current?.setVolume(identity, on ? 0 : 1);
        store.set((s) => ({
          silenced: on ? [...new Set([...s.silenced, identity])] : s.silenced.filter((x) => x !== identity),
        }));
      },
      setBackground: async (background) => {
        await media.current?.setBackground(background);
        saveBackground(background);
      },
      setExpanded: (expanded) => store.set({ expanded }),
      stay,
      retryMic: () => {
        store.set({ problem: null });
        const m = media.current;
        if (!m) return;
        m.setMic(true)
          .then(() => store.set({ micOn: true }))
          .catch((error) => store.set({ micOn: false, problem: problemOf(error) }));
      },
      clearEnded: () => store.set({ ended: null, problem: null, ...(store.get().callId ? {} : { channelId: null }) }),
      ringing,
      decline: () => {
        if (!ringing) return;
        void api.calls.decline(orgId, ringing.callId).catch(() => {});
        setRinging(null);
      },
      answer: async () => {
        if (!ringing) return;
        setRinging(null);
        await start(ringing.channelId);
      },
      attachVideo: (identity, source, el) => media.current?.attachVideo(identity, source, el) ?? (() => {}),
      level: (identity) => media.current?.level(identity) ?? ZERO,
      shown,
      markShown,
    }),
    [api, available, leave, markShown, me, orgId, ringing, shown, start, stay, store, toggle],
  );

  return <CallsContext.Provider value={value}>{children}</CallsContext.Provider>;
}
