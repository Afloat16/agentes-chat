import { type Agent, type Channel, keys, useAddChannelMember, useTakesBlocks } from "@agenteschat/client";
import { canEditAudience } from "@agenteschat/client/lib/audience";
import { addsAgentsTo } from "@agenteschat/client/lib/permissions";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, useContext } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import { liquidHere, RowAction, Text, useTheme } from "@/ui";
import { ComposerBackdrop } from "@/ui/Composer";
import { composerGlass } from "@/ui/field-surface";
import { SPACE } from "@/ui/rhythm";
import { useAskAdmin } from "../shared/AdminAsk";
import { AgentFace } from "../shared/Face";
import { useErrorToast, useMeId, useMyRoleIds } from "../shared/hooks";

/** Whether a recording waits in the field the line is over: a voice message can't carry "Ask once". */
export const BesideTake = createContext(false);

/**
 * Over the field while the draft names an agent picked with "@" that isn't in the channel: ask them this once, add
 * them, or, for who may do neither, ask an admin. `once`: they answer the message being written, and the way back.
 */
export function OutsideAgentLine({
  channel,
  agent,
  once: asked,
  onOnce,
  onDone,
}: {
  channel: Channel;
  agent: Agent;
  once: boolean;
  onOnce: (once: boolean) => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const { orgId, org } = useOrg();
  const meId = useMeId() ?? "";
  const myRoleIds = useMyRoleIds();
  const qc = useQueryClient();
  const failed = useErrorToast();
  const add = useAddChannelMember(orgId);
  const askAdmin = useAskAdmin({ what: "channel_agent", channelId: channel.id, agentId: agent.id });
  // A server from before blocks may not know "Ask once" either: it would post the message and nobody would answer.
  const knowsOnce = useTakesBlocks();
  const besideTake = useContext(BesideTake);
  const once = asked && !besideTake;
  const places = addsAgentsTo(channel, meId, org) && canEditAudience(org ?? undefined, agent, meId, myRoleIds);
  const glass = composerGlass(liquidHere, useTheme());
  return (
    <View style={[styles.line, glass && styles.onGlass]} accessibilityLiveRegion="polite">
      {glass ? <ComposerBackdrop radius={16} /> : null}
      <View style={styles.who}>
        <AgentFace agentId={agent.id} size={20} live={false} />
        <Text variant="footnote" tone="muted" style={styles.words}>
          {t(once ? "mentions.askOnceOn" : "mentions.offer", { name: agent.name })}
        </Text>
      </View>
      <View style={styles.acts}>
        {once ? (
          <RowAction label={t("common.cancel")} onPress={() => onOnce(false)} />
        ) : (
          <>
            {places ? (
              <>
                {knowsOnce && !besideTake ? (
                  <RowAction
                    strong
                    label={t("mentions.askOnce")}
                    disabled={add.isPending}
                    onPress={() => onOnce(true)}
                  />
                ) : null}
                <RowAction
                  strong
                  label={t("mentions.add")}
                  disabled={add.isPending}
                  onPress={() =>
                    // A refusal is said also once the line is gone, where `mutate`'s own `onError` isn't called.
                    void add
                      .mutateAsync(
                        { channelId: channel.id, member: { agentId: agent.id } },
                        {
                          // No toast: the conversation's own line says who joined, for everyone.
                          onSuccess: () => {
                            void qc.invalidateQueries({ queryKey: keys.roster(orgId, channel.id) });
                            onDone();
                          },
                        },
                      )
                      .catch(failed)
                  }
                />
              </>
            ) : (
              <RowAction strong {...askAdmin} />
            )}
            <RowAction label={t("mentions.dismiss")} disabled={add.isPending} onPress={onDone} />
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: SPACE[3], paddingBottom: SPACE[1] },
  // On the glass field it stands on a plate of its own, as the field's other lines do (TalkAsks.tsx).
  onGlass: { paddingHorizontal: SPACE[3], paddingVertical: SPACE[1], marginBottom: SPACE[1] },
  who: { flexDirection: "row", alignItems: "center", gap: SPACE[2], flexShrink: 1 },
  words: { flexShrink: 1 },
  acts: { flexDirection: "row", flexWrap: "wrap", columnGap: SPACE[3] },
});
