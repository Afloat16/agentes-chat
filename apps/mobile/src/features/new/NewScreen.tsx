import { createsRoutinesFor } from "@agenteschat/client/lib/audience";
import { isPersonal } from "@agenteschat/client/lib/workspace-mode";
import { useTrueSheetNavigation } from "@lodev09/react-native-true-sheet/navigation/expo-router";
import { useIsFocused } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { BackHandler, Keyboard, type TextInputInstance } from "react-native";
import { useOrg } from "@/providers/org";
import { GroupedHeader, GroupedList, GroupedRow, type IconName, SearchField, SheetScreen, SheetTitle } from "@/ui";
import { router } from "@/ui/navigation";
import { busyAgents } from "../agents/logic";
import { useCreateLive } from "../live-files/shared/useCreateLive";
import { useDirectory } from "../shared/hooks";
import { goBack } from "../shared/parts";
import { useConversations, useWorkingNow } from "../shared/queries";
import { newWikiPage } from "../wiki/WikiScreen";
import { ChatTargets } from "./ChatTargets";
import { type CreateItem, createItems } from "./logic";
import { NEW_SHEET_DETENTS as DETENTS_REST } from "./sheet";
import { useOpenDm } from "./useOpenDm";

const DETENTS_TYPING = [1];

/**
 * "New", the "+" of the tabs, as the system's new message: a sheet over the list, the "Para:" field in its head
 * (nothing focused until the person taps). Under it, everything as rows: what to start; the agents, the one you talked
 * to last first, a tap opening your conversation in this sheet's place (its keyboard down, as every screen opens: the
 * person taps the field); then the people, and "Invite people" at their end. Typing raises the sheet to the full detent
 * with the keyboard and filters the same agents and people (what to start steps aside, at once, as the system's own
 * search lists do).
 */
export function NewScreen() {
  const { t } = useTranslation();
  const focused = useIsFocused();
  const navigation = useTrueSheetNavigation();
  const { org } = useOrg();
  const dir = useDirectory();
  const list = useConversations();
  const busy = busyAgents(useWorkingNow());
  const openDm = useOpenDm();
  const field = useRef<TextInputInstance>(null);
  const [q, setQ] = useState("");
  const [typing, setTyping] = useState(false);
  const typed = q.trim();
  // Some agent this person may make a routine for (`createsRoutinesFor`: they set up its routines and it answers them).
  const createsRoutines = dir.agents.some((a) => createsRoutinesFor(a));
  const items = createItems(org, { createsRoutines });
  const invite = !typed && items.includes("invite");

  const cancel = () => {
    Keyboard.dismiss();
    goBack();
  };

  // The keyboard up: the sheet rises to the whole screen (the system animates the detent change); down, it may rest
  // at its opening height again. The route is a TrueSheet screen (`app/(app)/_layout.tsx`): its heights are its `detents`.
  useEffect(() => {
    navigation.setOptions({ detents: typing ? DETENTS_TYPING : DETENTS_REST });
  }, [navigation, typing]);

  // Android's back drops the keyboard first (as the field's blur does), not the sheet.
  useEffect(() => {
    if (!typing || !focused) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      field.current?.blur();
      Keyboard.dismiss();
      return true;
    });
    return () => sub.remove();
  });

  return (
    <SheetScreen>
      <SheetTitle
        title={t("mobile.new.title")}
        onClose={cancel}
        under={
          <SearchField
            ref={field}
            value={q}
            onChangeText={setQ}
            onFocus={() => setTyping(true)}
            onBlur={() => setTyping(false)}
            recipientLabel={t("mobile.new.to")}
            placeholder={t("mobile.new.search")}
            accessibilityLabel={t("mobile.new.chatSearch")}
            autoCapitalize="words"
            showCancel={false}
          />
        }
      />
      {!typed ? <CreateList items={items.filter((i) => i !== "invite")} /> : null}
      <ChatTargets
        q={typed}
        recent={list.rows}
        busy={busy}
        invite={invite}
        onAgent={(agentId) => void openDm({ agentId }, { replace: true })}
        onPerson={(userId) => void openDm({ userId }, { replace: true })}
        onClear={() => setQ("")}
      />
    </SheetScreen>
  );
}

const CREATE_ICON: Record<Exclude<CreateItem, "invite">, IconName> = {
  agent: "agent",
  channel: "hash",
  task: "checkc",
  routine: "clock",
  wiki: "file",
  spreadsheet: "spreadsheet",
  slides: "slides",
  canvas: "canvas",
};

/**
 * What to start, as rows. A personal workspace's channel is a group conversation, and its wiki is for its person's agents (ADR 0159). A
 * spreadsheet, a presentation or a canvas is made in the Drive at once and opens on its own screen (ADR 0196 §9).
 */
function CreateList({ items }: { items: CreateItem[] }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const maker = useCreateLive();
  // The short names reuse labels already translated in every language (a form field's or a screen's name elsewhere).
  // Each name says what it makes: only a routine, which its name alone doesn't explain, keeps its line.
  const spec: Record<Exclude<CreateItem, "invite">, { label: string; sub?: string; onPress: () => void }> = {
    agent: { label: t("missions.new.agent"), onPress: () => router.push("/new-agent") },
    channel: {
      label: isPersonal(org) ? t("mobile.new.channelPersonal") : t("missions.new.channel"),
      onPress: () => router.push("/new-channel"),
    },
    task: { label: t("mobile.agent.task"), onPress: () => router.push("/issues/new") },
    routine: {
      label: t("routines.panel.eyebrow"),
      sub: t("mobile.new.routineHint"),
      onPress: () => router.push("/routines/new"),
    },
    wiki: {
      label: t("mobile.new.wikiPage"),
      onPress: () => newWikiPage(),
    },
    spreadsheet: {
      label: t("live.kinds.spreadsheet"),
      onPress: () => void maker.make("spreadsheet"),
    },
    slides: {
      label: t("live.kinds.slides"),
      onPress: () => void maker.make("slides"),
    },
    canvas: {
      label: t("live.kinds.canvas"),
      onPress: () => void maker.make("canvas"),
    },
  };
  const create = items.filter((i): i is Exclude<CreateItem, "invite"> => i !== "invite");
  if (create.length === 0) return null;
  return (
    <>
      <GroupedHeader>{t("mobile.new.create")}</GroupedHeader>
      <GroupedList>
        {create.map((item) => (
          <GroupedRow
            key={item}
            icon={CREATE_ICON[item]}
            {...spec[item]}
            subLines={2}
            chevron
            disabled={maker.busy !== null}
          />
        ))}
      </GroupedList>
    </>
  );
}
