import { hidesAgentPage } from "@agenteschat/client/lib/agent-facts";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { EmptyState } from "@/ui";
import { useColors, useDirectory } from "../shared/hooks";
import { PushedHeader } from "../shared/parts";
import { SheetHostProvider } from "../shared/SheetHost";

/** An agent's page or a part of it, where it opens for me; else why it doesn't, under a bar that goes back. */
export function AgentGate({ id, children }: { id: string; children: ReactNode }) {
  const { t } = useTranslation();
  const agent = useDirectory().anyAgent(id);
  // No longer in the team (archived or deleted): its messages name it, it has no page.
  if (agent?.former) return <Closed name={agent.name} why={t("profile.former")} />;
  // A teammate's private agent whose page doesn't open for me: as on the web, and as the server answers its link.
  if (hidesAgentPage(agent)) return <Closed name="" why={t("agent.notFound")} />;
  return <SheetHostProvider>{children}</SheetHostProvider>;
}

function Closed({ name, why }: { name: string; why: string }) {
  const c = useColors();
  return (
    <View style={[styles.screen, { backgroundColor: c.bg }]}>
      <PushedHeader title={name} solid={false} />
      <EmptyState size="page" icon="agent" title={why} />
    </View>
  );
}

const styles = StyleSheet.create({ screen: { flex: 1 } });
