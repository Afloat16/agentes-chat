import { useWikiAction, useWikiPage } from "@agenteschat/client";
import { can } from "@agenteschat/client/lib/permissions";
import {
  type AudienceChoice,
  type AudienceKind,
  audienceKind,
  audienceOfKind,
  pickedOf,
  whoSeesLabel,
  wikiAudienceOf,
} from "@agenteschat/client/lib/who-sees";
import { modeKey } from "@agenteschat/client/lib/workspace-mode";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import {
  Button,
  GroupedFooter,
  GroupedList,
  GroupedRow,
  Locked,
  SheetFoot,
  SheetTitle,
  SkeletonList,
  useSheetWay,
} from "@/ui";
import { router } from "@/ui/navigation";
import { useFailed } from "../routines/hooks";
import { usePersonalView } from "../settings/hooks";
import { SettingsPage, useUnsavedGuard } from "../settings/parts";
import { LoadFailed } from "./FirstUse";
import { useHoldWhileBusy } from "./hold-screen";
import { useDirectory, useMeId, useOrgId } from "./hooks";
import { PaperScreen } from "./PaperScreen";
import { pickSeveral } from "./PickerSheet";
import { goBack, successHaptic } from "./parts";
import { personOptions } from "./pick-options";

/** Who sees something, as it comes: everyone here, or a list of people. */
type Sees = { mode: "everyone" | "people"; userIds?: readonly string[] };

/** The setting in a few words, from the directory's names. */
export function useWhoSeesLabel() {
  const { t } = useTranslation();
  const { org } = useOrg();
  const dir = useDirectory();
  const meId = useMeId();
  return (a: Sees) => whoSeesLabel(t, a, meId ?? "", (id) => dir.memberById.get(id)?.name, org);
}

/**
 * What the three options hold while someone chooses, told at each touch (`told`). `listed`: others stay on a list (a
 * page's roles), so it is a list even of me alone.
 */
export function useWhoSeesDraft(value: Sees, listed = false, told?: (choice: AudienceChoice) => void) {
  const meId = useMeId() ?? "";
  const alone = listed ? "people" : "me";
  const [now, setNow] = useState<{ kind: AudienceKind; picked: string[] }>(() => {
    const kind = audienceKind(value, meId);
    return { kind: kind === "me" ? alone : kind, picked: [...pickedOf(value, meId)] };
  });
  const set = (kind: AudienceKind, picked: string[]) => {
    setNow({ kind, picked });
    told?.(audienceOfKind(kind, picked, meId));
  };
  return {
    ...now,
    choice: audienceOfKind(now.kind, now.picked, meId),
    pick: (kind: AudienceKind) => set(kind, now.picked),
    /** The people it is for. With nobody else in it, it is for me: a list never names nobody. */
    pickPeople: (ids: string[]) => (ids.some((id) => id !== meId) ? set("people", ids) : set(alone, [meId])),
  };
}

/**
 * "Quem vê" (ADR 0151), the web's three options as rows. The people of the third are picked on the sheet's next page,
 * each touch counting at once, and stand under its name.
 */
export function WhoSeesRows({ draft }: { draft: ReturnType<typeof useWhoSeesDraft> }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const dir = useDirectory();
  const meId = useMeId() ?? "";
  const says = useWhoSeesLabel();
  // Anyone but an administrator stays on a list they make, so they aren't among the ones to pick.
  const stays = !can(org, "administrator");
  const { kind, picked } = draft;
  const some = picked.some((id) => id !== meId);
  const choosePeople = () => {
    if (some && kind !== "people") draft.pick("people");
    void pickSeveral({
      title: t("whoSees.people"),
      options: personOptions(
        [...dir.memberById.values()].filter((m) => !stays || m.userId !== meId),
        (m) => m.email,
      ),
      values: picked.filter((id) => !stays || id !== meId),
      apply: (ids) => draft.pickPeople(stays ? [meId, ...ids] : ids),
    });
  };
  return (
    <GroupedList>
      <GroupedRow
        icon="globe"
        label={t(modeKey(org, "whoSees.everyone"))}
        checked={kind === "everyone"}
        onPress={() => draft.pick("everyone")}
      />
      <GroupedRow icon="lock" label={t("whoSees.me")} checked={kind === "me"} onPress={() => draft.pick("me")} />
      <GroupedRow
        icon="person"
        label={t("whoSees.people")}
        {...(kind === "people" && some ? { sub: says(draft.choice), subLines: 0 } : {})}
        checked={kind === "people"}
        onPress={choosePeople}
      />
    </GroupedList>
  );
}

/** Who sees it whatever is picked: administrators, unless nobody else is here (ADR 0159). `more`: what else is true. */
function SeesNote({ more }: { more?: string | undefined }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { solo } = usePersonalView();
  const said = [more, solo ? undefined : t(modeKey(org, "whoSees.admins"))].filter((words) => words !== undefined);
  const [a, b] = said;
  return a ? <GroupedFooter>{b ? t("common.joinSentences", { a, b }) : a}</GroupedFooter> : null;
}

/** Who will see what is being made, in a tray: a touch counts at once, there is nothing to save yet. */
export function WhoWillSeeTray({
  title,
  value,
  apply,
}: {
  title: string;
  value: AudienceChoice;
  apply: (choice: AudienceChoice) => void;
}) {
  const draft = useWhoSeesDraft(value, false, apply);
  return (
    <>
      <SheetTitle title={title} />
      <View>
        <WhoSeesRows draft={draft} />
        <SeesNote />
      </View>
    </>
  );
}

/** Who sees what is there already, in a tray: kept by its button, as one change. */
export function WhoSeesTray({
  title,
  value,
  note,
  saving,
  save,
}: {
  title: string;
  value: Sees;
  /** What else is true of it, said before the administrators' line. */
  note?: string;
  saving: boolean;
  save: (choice: AudienceChoice) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const failed = useFailed();
  const { close } = useSheetWay();
  const draft = useWhoSeesDraft(value);
  const [opened] = useState(() => JSON.stringify(draft.choice));
  const changed = JSON.stringify(draft.choice) !== opened;
  const leave = useUnsavedGuard(changed);
  const saved = useHoldWhileBusy(saving);
  const keep = () =>
    void save(draft.choice).then(() => {
      successHaptic();
      leave();
      saved(close);
    }, failed);
  return (
    <>
      <SheetTitle title={title} />
      <Locked when={saving}>
        <WhoSeesRows draft={draft} />
        <SeesNote more={note} />
      </Locked>
      <SheetFoot>
        <Button
          variant="primary"
          wide
          label={t("common.save")}
          loading={saving}
          disabled={!saving && !changed}
          onPress={keep}
        />
      </SheetFoot>
    </>
  );
}

/** A wiki page's "Quem vê" (`slug`), saved from the bar. */
export function WhoSeesScreen({ slug }: { slug: string }) {
  const { t } = useTranslation();
  const page = useWikiPage(useOrgId(), slug);
  const p = page.data;
  if (!p)
    return (
      <SettingsPage title={t("whoSees.pageTitle")}>
        {page.isError ? (
          <LoadFailed error={page.error} onRetry={() => void page.refetch()} />
        ) : (
          <SkeletonList rows={3} />
        )}
      </SettingsPage>
    );
  return (
    <PageForm
      key={p.id}
      slug={p.slug}
      roleIds={p.audience?.roleIds ?? []}
      value={p.audience ? { mode: "people", userIds: p.audience.userIds } : { mode: "everyone" }}
    />
  );
}

function PageForm({ slug, roleIds, value }: { slug: string; roleIds: string[]; value: Sees }) {
  const { t } = useTranslation();
  const failed = useFailed();
  const { org } = useOrg();
  const action = useWikiAction(useOrgId());
  const draft = useWhoSeesDraft(value, roleIds.length > 0);
  const save = () =>
    action.mutate(
      { type: "who", slug, audience: wikiAudienceOf(draft.choice, roleIds, draft.kind) },
      {
        onSuccess: () => {
          successHaptic();
          goBack();
        },
        onError: failed,
      },
    );
  return (
    <PaperScreen
      title={t("whoSees.pageTitle")}
      action={{ label: t("common.save"), disabled: action.isPending, onPress: save }}
    >
      <View style={styles.in}>
        <Locked when={action.isPending} style={styles.fields}>
          <View>
            <WhoSeesRows draft={draft} />
            <SeesNote more={roleIds.length > 0 && draft.kind === "people" ? t("whoSees.rolesToo") : undefined} />
          </View>
          {can(org, "manage_roles") ? (
            <GroupedList>
              <GroupedRow
                label={t("whoSees.moreOptions")}
                chevron
                onPress={() => router.replace({ pathname: "/wiki-audience", params: { slug } })}
              />
            </GroupedList>
          ) : null}
        </Locked>
      </View>
    </PaperScreen>
  );
}

const styles = StyleSheet.create({
  in: { padding: 16 },
  fields: { gap: 16 },
});
