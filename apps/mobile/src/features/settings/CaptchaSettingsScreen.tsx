import { useCaptcha, useSaveCaptcha } from "@agenteschat/client";
import { settingsFrozen } from "@agenteschat/client/lib/deletion";
import { can } from "@agenteschat/client/lib/permissions";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/providers/org";
import { GroupedList, GroupedRow } from "@/ui";
import { LoadFailed } from "../shared/FirstUse";
import { useErrorToast } from "../shared/hooks";
import { Gap } from "./parts";

/** The phone's one switch after Workspace mode, with no end-user allowance dashboard. */
export function CaptchaRecoverySwitch() {
  const { t } = useTranslation();
  const { orgId, org } = useOrg();
  const failed = useErrorToast();
  const settings = useCaptcha(orgId);
  const save = useSaveCaptcha(orgId);
  const editable = can(org, "configure") && !settingsFrozen(org, "general");
  if (!settings.data)
    return settings.isError ? <LoadFailed error={settings.error} onRetry={() => void settings.refetch()} /> : null;
  const enabled =
    save.isPending && save.variables?.enabled !== undefined ? save.variables.enabled : settings.data.policy.enabled;
  return (
    <>
      <Gap />
      <GroupedList>
        <GroupedRow
          label={t("settings.captcha.enabled")}
          hint={{
            name: t("common.about", { label: t("settings.captcha.enabled") }),
            text: t("settings.captcha.disclosureText"),
          }}
          toggle={enabled}
          disabled={!editable || save.isPending}
          onPress={() => save.mutate({ enabled: !enabled }, { onError: failed })}
        />
      </GroupedList>
    </>
  );
}
