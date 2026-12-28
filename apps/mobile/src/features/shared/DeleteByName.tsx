import { errorText } from "@agenteschat/client/lib/errors";
import { matchesName } from "@agenteschat/client/lib/text";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button, GroupedFooter, GroupedHeader, GroupedList, Text } from "@/ui";
import { SettingsPage } from "../settings/parts";
import { TextArea } from "./TextArea";

/**
 * Deleting an agent or a channel for good, as the web's dialogs: what goes and what stays, its name typed to confirm,
 * then the button that deletes it.
 */
export function DeleteByName({
  title,
  help,
  also,
  typeName,
  name,
  action,
  remove,
  onConfirm,
}: {
  title: string;
  help: string;
  /** A second line of what goes with it. */
  also?: string;
  /** What to type, over the field. */
  typeName: string;
  name: string;
  action: string;
  /** The write that deletes it. */
  remove: { isPending: boolean; error: unknown; reset: () => void };
  onConfirm: (typed: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const [typed, setTyped] = useState("");
  // A channel's may be typed with its "#", as it is read. An agent's own name may start with one.
  const named = matchesName(typed, name) || matchesName(typed.replace(/^#/, ""), name);
  const ready = named && !remove.isPending;
  const confirm = () => {
    if (ready) onConfirm(typed);
  };
  return (
    <SettingsPage title={title} locked={remove.isPending}>
      <GroupedFooter>{help}</GroupedFooter>
      {also ? <GroupedFooter>{also}</GroupedFooter> : null}
      {/* What to type stays in sight over the field (a placeholder went as the first letter came), the name in it. */}
      <GroupedHeader>{typeName}</GroupedHeader>
      {/* A field row of the page, the list its surface, as every field of the agent's pages. */}
      <GroupedList>
        <TextArea
          value={typed}
          onChangeText={(v) => {
            setTyped(v);
            remove.reset();
          }}
          placeholder={name}
          multiline={false}
          minHeight={50}
          maxLength={100}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="done"
          onSubmitEditing={confirm}
          accessibilityLabel={typeName}
          style={styles.bare}
        />
      </GroupedList>
      {remove.error ? (
        <Text variant="footnote" tone="danger" style={styles.error} accessibilityLiveRegion="polite">
          {errorText(t, remove.error, i18n.language)}
        </Text>
      ) : null}
      {/* A button that deletes, in the danger color, as wide as the page: a row with a faded tile read as dead. */}
      <View style={styles.act}>
        <Button
          variant="secondary"
          danger
          wide
          label={action}
          disabled={!ready}
          loading={remove.isPending}
          onPress={confirm}
        />
      </View>
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  error: { paddingHorizontal: 16, paddingTop: 8 },
  act: { paddingTop: 24 },
  bare: { borderWidth: 0, borderRadius: 0, backgroundColor: "transparent" },
});
