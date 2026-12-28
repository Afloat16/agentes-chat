import {
  type Agent,
  type ArtifactDetail,
  type FileConversationRef,
  keys,
  type LiveSelection,
  type Message,
  newClientId,
  postMessageMutation,
  type TalkKind,
  useApi,
  useFileUnread,
} from "@agenteschat/client";
import { activityText } from "@agenteschat/client/lib/activity";
import { looksLikeApiKey } from "@agenteschat/client/lib/api-key-text";
import { agentGrammar } from "@agenteschat/client/lib/grammar";
import { textOrMedia } from "@agenteschat/client/lib/media";
import { joinDrafts, tooLongToSend } from "@agenteschat/client/lib/message-length";
import { can } from "@agenteschat/client/lib/permissions";
import { MutationObserver, useQueryClient } from "@tanstack/react-query";
import { memo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AccessibilityInfo, StyleSheet, type TextInputInstance, View } from "react-native";
import { drafts } from "@/lib/drafts";
import { useOrg } from "@/providers/org";
import {
  Button,
  Count,
  corners,
  DOCK,
  type DockShape,
  Icon,
  type IconName,
  PressScale,
  SOFT_BUTTON,
  Text,
  TOUCH,
  useTheme,
  useToast,
} from "@/ui";
import { FIELD_COLUMNS } from "@/ui/Composer";
import { SPACE } from "@/ui/rhythm";
import { os } from "@/ui/Text";
import { CHROME_MAX_SCALE } from "@/ui/type-scale";
import { FitText } from "@/ui/WordCutText";
import { nameInk, workingEntries } from "../../chat/logic";
import { ComposerQuote } from "../../chat/QuoteLine";
import { useKeyGuard } from "../../chat/useKeyGuard";
import { AgentFace } from "../../shared/Face";
import { useDirectory, useErrorToast, useMeId, useOrgId } from "../../shared/hooks";
import { agentLook } from "../../shared/logic";
import { MentionCount, useLatest } from "../../shared/parts";
import { useSheet } from "../../shared/SheetHost";
import { FIELD_LEAST, GlassField } from "../shared/GlassField";
import { letKeysGo } from "../shared/KeepsKeys";
import { dockLine, dockSend } from "./dock";
import { type TalkFile, useFileAgent, useOpenFileTalk, useTalkMessages, useTalkRuns } from "./hooks";
import { aboutWords, talkKindOf } from "./logic";
import { fileWords, keepFileWords, useFileWords, wordsToTalk } from "./store";

/** The agent's face in the glass, in each of its shapes. */
export const DOCK_FACE = 32;
/** How long it says that the words went, and what didn't go, which one reads and may want to look into. */
const SAID_MS = 3200;
const MISSED_MS = 8000;

type How = "sent" | "waits" | "refused";
/** What the glass holds over the page's own: the place to write, then what became of the words. */
type Now =
  | { at: "write"; about: LiveSelection | null; words: string; opened: number }
  | { at: "said"; how: How; to: string | null };

export interface FileDock {
  /** The file's agent (`useFileAgent`), whose face asks for a change in every shape of the glass. */
  agent: Agent | null;
  /** That face's words ("Ask Flor for a change"), null with no agent to ask. */
  label: string | null;
  /** The glass while one writes and right after; null: the page's own shape, or `rest`. */
  shape: DockShape | null;
  /** The glass with nothing in one's hands. `end`: the page's own button at its end. */
  rest: (end?: ReactNode) => DockShape;
  /** The place to write, about this part of the file, `words` in it (unless some were left there). */
  write: (about?: LiveSelection | null, words?: string) => void;
  messages: Message[];
}

/**
 * The glass at a file's foot (`Dock`, ADR 0339) as the way to its conversation (ADR 0199): it says what one may ask of
 * the file's agent, what an agent is doing there, or what was said and not read yet; pressed, it becomes the place to
 * write, over the keyboard, and says what became of the words with the conversation a touch away. So a change is asked
 * for without leaving the file. `edits`: this person may change it (who only reads it asks, but not for a change).
 * `inSight`: the part of it on screen (a slide), which the words are about unless they say another.
 */
export function useFileDock(
  file: TalkFile | undefined,
  { edits, inSight = null }: { edits: boolean; inSight?: LiveSelection | null },
): FileDock {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const { org } = useOrg();
  const meId = useMeId();
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const failed = useErrorToast();
  const askAboutKey = useKeyGuard(useSheet());
  const messages = useTalkMessages(file?.conversation);
  const agent = useFileAgent(file, messages);
  const open = useOpenFileTalk(file);
  const kind = talkKindOf(file);
  const writes = can(org, "post");
  const asked = writes ? agent : null;
  const [now, setNow] = useState<Now | null>(null);
  const [tall, setTall] = useState<number>(FIELD_LEAST);
  // What the words left in the glass are about, while the file is on screen.
  const about = useRef<LiveSelection | null>(null);
  const isWriting = useRef(false);
  isWriting.current = now?.at === "write";

  const write = useLatest((part: LiveSelection | null = null, words?: string) => {
    if (!file) return;
    const left = fileWords(file.id, file.conversation);
    const on = part ?? (left ? about.current : inSight);
    if (!writes) return open({ selection: on });
    about.current = on;
    setNow({ at: "write", about: on, words: left || (words ?? ""), opened: Date.now() });
  });
  const openTalk = useLatest(() => {
    setNow(null);
    open({ selection: about.current });
  });
  const close = useCallback(() => {
    drafts.left();
    setNow((n) => (n?.at === "write" ? null : n));
  }, []);

  /** What became of the words, unless the person is already writing others: then it is said over the page. */
  const say = (how: How, to: string | null) => {
    if (isWriting.current && how !== "sent") toast({ title: t(SAYS[how]), icon: how === "waits" ? "clock" : "x" });
    else setNow({ at: "said", how, to });
  };
  const send = useLatest((typed: string, on: LiveSelection | null, sure: boolean) => {
    if (!file || !kind || !meId || !typed.trim()) return;
    if (tooLongToSend(typed)) {
      // The conversation's own field says why they can't go, and offers to send them as a file.
      openTalk();
      return;
    }
    const talk = file.conversation;
    keepFileWords(file.id, talk, "");
    const key = sure ? null : looksLikeApiKey(typed);
    if (key) {
      setNow(null);
      askAboutKey(typed, key, {
        back: (words) => {
          if (!words) return;
          keepFileWords(file.id, talk, words);
          write(on);
        },
        send: () => send(typed, on, true),
      });
      return;
    }
    const { body, called } = dockSend(typed, asked);
    const to = called ? (asked?.name ?? null) : null;
    about.current = null;
    setTall(FIELD_LEAST);
    say("sent", to);
    const post = (at: FileConversationRef) =>
      new MutationObserver(
        qc,
        postMessageMutation(api, qc, orgId, at.channelId, {
          me: { id: meId },
          mentioned: () => (called && asked ? [asked.id] : []),
          // The message is in the conversation either way, with its reason and its retry.
          onFailed: (_error, { waits }) => say(waits ? "waits" : "refused", to),
        }),
      )
        .mutate({
          body,
          clientId: newClientId(),
          threadId: at.rootId,
          ...(on ? { meta: { liveRef: { artifactId: file.id, kind, title: file.title, selection: on } } } : {}),
        })
        .catch(() => {});
    if (talk) {
      void post(talk);
      return;
    }
    // Its first message makes the conversation.
    api.artifacts.conversation(orgId, file.id).then(
      (made) => {
        const head = keys.artifact(orgId, file.id);
        qc.setQueryData<ArtifactDetail>(head, (a) =>
          a && !a.conversation
            ? { ...a, conversation: { ...made, count: 0, lastAt: null, participants: [], working: false } }
            : a,
        );
        void qc.invalidateQueries({ queryKey: head, exact: true });
        wordsToTalk(file.id, made);
        void post(made);
      },
      (error) => {
        // Said nowhere: they are back in the glass, before whatever is being written there by now.
        const words = joinDrafts(typed, fileWords(file.id, null));
        keepFileWords(file.id, null, words);
        drafts.left();
        about.current = on;
        setNow((n) => (n?.at === "write" ? { ...n, about: on, words, opened: Date.now() } : null));
        failed(error);
      },
    );
  });

  useEffect(() => {
    if (now?.at !== "said") return;
    const id = setTimeout(() => setNow((n) => (n === now ? null : n)), now.how === "sent" ? SAID_MS : MISSED_MS);
    return () => clearTimeout(id);
  }, [now]);

  const askFor = (who: Agent) => t(edits ? "mobile.live.dock.ask" : "live.conversation.ask", agentGrammar(who.name));
  const label = agent ? askFor(agent) : null;
  const hint = asked
    ? askFor(asked)
    : kind
      ? t("mobile.live.talk.start", { what: t(`live.conversation.this.${kind}`) })
      : "";
  const agentId = asked?.id ?? null;
  // Their face is beside it.
  const short = asked && edits ? t("mobile.live.dock.askShort") : hint;
  const fileId = file?.id ?? "";
  const talk = file?.conversation ?? null;
  const shape = useMemo<DockShape | null>(() => {
    if (!now) return null;
    if (now.at === "said")
      return {
        key: `said-${now.how}`,
        height: DOCK.height,
        content: <Said how={now.how} to={now.to} onOpen={openTalk} />,
      };
    return {
      key: "write",
      height: Math.max(FIELD_LEAST, tall),
      side: DOCK.keys.side,
      content: (
        <Writes
          key={now.opened}
          agentId={agentId}
          kind={kind}
          hint={hint}
          about={now.about}
          words={now.words}
          onWords={(words) => keepFileWords(fileId, talk, words)}
          onAbout={(on) => {
            about.current = on;
          }}
          onHeight={setTall}
          onSend={(words, on) => send(words, on, false)}
          onClose={close}
        />
      ),
    };
  }, [now, tall, agentId, kind, hint, fileId, talk, openTalk, send, close]);
  const rest = useCallback(
    (end?: ReactNode): DockShape => ({
      key: "rest",
      height: DOCK.height,
      content:
        file && kind ? (
          <Rests
            file={file}
            agentId={agentId}
            hint={hint}
            short={short}
            end={end}
            onWrite={write}
            onOpen={openTalk}
            writes={writes}
          />
        ) : null,
    }),
    [file, kind, agentId, hint, short, write, openTalk, writes],
  );
  return { agent, label, shape, rest, write, messages };
}

/**
 * The glass with nothing in one's hands: the agent's face and what to do with it (`dockLine`), then the conversation,
 * once something was said there. It hears that conversation by itself, so its news never draws the file again.
 */
const Rests = memo(function Rests({
  file,
  agentId,
  hint,
  short,
  writes,
  end,
  onWrite,
  onOpen,
}: {
  file: TalkFile;
  /** Whom it asks; null: it only talks about the file. */
  agentId: string | null;
  /** "Ask Flor for a change", "Talk about this document"; and in less room. */
  hint: string;
  short: string;
  /** I may write there. */
  writes: boolean;
  end: ReactNode;
  onWrite: () => void;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  const { colors, scheme } = useTheme();
  const orgId = useOrgId();
  const meId = useMeId();
  const dir = useDirectory();
  const talk = file.conversation ?? null;
  const messages = useTalkMessages(talk);
  const runs = useTalkRuns(file.id, talk);
  const { unread, mentions } = useFileUnread(orgId, file.id);
  const draft = useFileWords(file.id, talk);
  const line = useMemo(() => {
    const entries = workingEntries(runs, [], (id) => dir.anyAgent(id)?.name ?? "");
    const worker = entries.find((e) => e.type === "agent");
    const said = unread > 0 ? messages.findLast((m) => m.author.id !== meId) : undefined;
    return dockLine({
      draft,
      working: worker ? { agentId: worker.id, text: activityText(t, entries) } : null,
      unread: said ? { name: dir.nameOf(said.author), text: textOrMedia(t, said.body, said.meta) } : null,
    });
  }, [draft, runs, unread, messages, meId, dir, t]);
  // The file says how many as it was last read, and what was said since then stands in the conversation already.
  const count = Math.max(talk?.count ?? 0, messages.length);
  const face = line.kind === "working" ? line.agentId : agentId;
  const words = line.kind === "hint" ? hint : line.text;
  const color =
    line.kind === "working"
      ? nameInk(agentLook(dir.anyAgent(line.agentId)).color, scheme === "dark")
      : line.kind === "hint"
        ? colors.muted
        : colors.ink;
  const reads = line.kind === "unread" || !writes;
  return (
    <View style={styles.rest}>
      <PressScale
        haptic={false}
        onPress={reads ? onOpen : () => onWrite()}
        accessibilityRole="button"
        accessibilityLabel={line.kind === "draft" ? `${t("mobile.chats.draft")} ${words}` : words}
        {...(reads ? { accessibilityHint: t("mobile.live.talk.openHint") } : {})}
        style={styles.fill}
        contentStyle={styles.ask}
      >
        <Who agentId={face} works={line.kind === "working"} />
        <FitText
          variant="body"
          whole={words}
          short={line.kind === "hint" ? short : words}
          maxFontSizeMultiplier={CHROME_MAX_SCALE}
          style={[line.kind === "unread" || line.kind === "working" ? styles.strong : null, { color }]}
        />
      </PressScale>
      {count > 0 || mentions > 0 ? (
        <PressScale
          onPress={onOpen}
          accessibilityRole="button"
          accessibilityLabel={[
            t("live.conversation.toggle", { count }),
            mentions > 0 ? t("shell.unreadMentions", { count: mentions }) : null,
          ]
            .filter(Boolean)
            .join(", ")}
          hitSlop={{ top: SLOP, bottom: SLOP }}
          style={[styles.talk, { backgroundColor: colors.tonal }]}
          contentStyle={styles.talkIn}
        >
          <Icon name="chat" size={18} color={colors.ink2} />
          {mentions > 0 ? <MentionCount count={mentions} /> : <Count value={count} max={99} color={colors.ink2} />}
        </PressScale>
      ) : null}
      {end}
    </View>
  );
});

/** Who is asked, at the start of the glass: the agent's face, in its aura while it works, or the conversation's mark. */
function Who({ agentId, works = false }: { agentId: string | null; works?: boolean }) {
  const { colors } = useTheme();
  if (agentId)
    return (
      <AgentFace agentId={agentId} size={DOCK_FACE} live={false} mode={works ? "run" : "idle"} auraSize={DOCK.height} />
    );
  return (
    <View style={styles.mark}>
      <Icon name="chat" size={22} color={colors.muted} />
    </View>
  );
}

/** The place to write, over the keyboard: the conversation's own field, with what the words are about over them. */
function Writes({
  agentId,
  kind,
  hint,
  about,
  words,
  onWords,
  onAbout,
  onHeight,
  onSend,
  onClose,
}: {
  agentId: string | null;
  kind: TalkKind | null;
  hint: string;
  about: LiveSelection | null;
  words: string;
  onWords: (words: string) => void;
  onAbout: (about: LiveSelection | null) => void;
  onHeight: (height: number) => void;
  onSend: (words: string, about: LiveSelection | null) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const input = useRef<TextInputInstance | null>(null);
  const [text, setText] = useState(words);
  const [on, setOn] = useState(about);
  const typed = text.trim().length > 0;
  // The words go as the keyboard does, once.
  const sends = useRef(false);
  const over = useRef(false);
  const ends = useLatest(() => {
    if (over.current) return;
    over.current = true;
    if (sends.current) onSend(text, on);
    else onClose();
  });
  return (
    <GlassField
      input={input}
      value={text}
      onChangeText={(next) => {
        setText(next);
        onWords(next);
      }}
      hint={hint}
      onHeight={onHeight}
      onClose={ends}
      over={
        on && kind ? (
          <ComposerQuote
            title={aboutWords(t, kind, on)}
            cancelLabel={t("live.conversation.drop")}
            onCancel={() => {
              setOn(null);
              onAbout(null);
            }}
          />
        ) : null
      }
      start={<Who agentId={agentId} />}
      end={
        <PressScale
          to={0.9}
          unstable_pressDelay={0}
          disabled={!typed}
          onPress={() => {
            sends.current = true;
            letKeysGo(input, ends);
          }}
          accessibilityRole="button"
          accessibilityLabel={t("mobile.a11y.send")}
          accessibilityState={{ disabled: !typed }}
          hitSlop={FIELD_COLUMNS.inset}
          {...(typed ? { ripple: { color: colors.bg } } : {})}
          style={[styles.send, { backgroundColor: typed ? colors.ink : colors.tonal }]}
          contentStyle={styles.middle}
        >
          <Icon name="send" size={os === "ios" ? 18 : 24} color={typed ? colors.bg : colors.muted} />
        </PressScale>
      }
    />
  );
}

const SAYS = { waits: "voice.waiting", refused: "mobile.live.dock.notSent" } as const;
const MARKS: Record<How, IconName> = { sent: "check", waits: "clock", refused: "info" };

/** What became of the words, with the conversation a touch away. */
function Said({ how, to, onOpen }: { how: How; to: string | null; onOpen: () => void }) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const words =
    how === "sent" ? (to ? t("mobile.live.dock.sentTo", agentGrammar(to)) : t("mobile.live.dock.sent")) : t(SAYS[how]);
  useEffect(() => AccessibilityInfo.announceForAccessibility(words), [words]);
  const fill = how === "sent" ? colors.ink : how === "waits" ? colors.tonal : colors.danger;
  return (
    <View style={styles.said}>
      <View style={[styles.done, { backgroundColor: fill }]}>
        <Icon name={MARKS[how]} size={14} color={how === "waits" ? colors.ink2 : colors.bg} weight="semibold" />
      </View>
      <Text variant="cardTitle" numberOfLines={2} maxFontSizeMultiplier={CHROME_MAX_SCALE} style={styles.saidWords}>
        {words}
      </Text>
      <Button variant="secondary" size="sm" centered label={t("island.open")} onPress={onOpen} />
    </View>
  );
}

/** What a soft button in the glass reaches past itself, up and down. */
const SLOP = (TOUCH - SOFT_BUTTON) / 2;
const styles = StyleSheet.create({
  rest: { flex: 1, flexDirection: "row", alignItems: "center", gap: SPACE[2], paddingEnd: SPACE[2] },
  fill: { flex: 1, minWidth: 0 },
  ask: { flexDirection: "row", alignItems: "center", gap: SPACE[3], paddingStart: SPACE[2], height: DOCK.height },
  strong: { fontWeight: "500" },
  mark: { width: DOCK_FACE, height: DOCK_FACE, alignItems: "center", justifyContent: "center" },
  talk: { height: SOFT_BUTTON, borderRadius: SOFT_BUTTON / 2 },
  talkIn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: SPACE[1],
    paddingHorizontal: SPACE[3],
  },
  send: { width: FIELD_COLUMNS.button, height: FIELD_COLUMNS.button, borderRadius: FIELD_COLUMNS.button / 2 },
  middle: { alignItems: "center", justifyContent: "center" },
  said: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: SPACE[3],
    paddingStart: SPACE[3],
    paddingEnd: SPACE[2],
  },
  done: { width: 26, height: 26, ...corners(13, 13, 13, 4), alignItems: "center", justifyContent: "center" },
  saidWords: { flex: 1, minWidth: 0, fontWeight: "500" },
});
