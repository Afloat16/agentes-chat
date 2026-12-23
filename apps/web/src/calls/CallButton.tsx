import { useChannelCall } from "@agenteschat/client";
import { Button } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { useCallAiBefore } from "./CallAi";
import { useCallState, useCalls } from "./CallProvider";
import { useOpenCall } from "./conversation";

/**
 * The header's call glyph: starts or joins the conversation's call; pressed while this tab is in it (opens it).
 * `agentId`: the DM's agent, whose AI not answering now its words say too; the call starts all the same.
 */
export function CallButton({ channelId, name, agentId }: { channelId: string; name?: string; agentId?: string }) {
  const { t } = useTranslation();
  const calls = useCalls();
  const openCall = useOpenCall();
  const here = useCallState((s) => s.channelId === channelId && (s.callId !== null || s.status === "connecting"));
  const { org } = useOrg();
  // Lodi is in a meeting elsewhere from here: its card in the conversation is where that is followed and stopped.
  const outside = Boolean(useChannelCall(org.id, channelId, Boolean(calls?.available))?.meetingId) && !here;
  const before = useCallAiBefore(Boolean(agentId));
  if (!calls?.available) return null;
  const cantAnswer = agentId && !outside && !here ? before(agentId) : null;
  const start = name ? t("call.callName", { name }) : t("call.start");
  const label = outside
    ? t("callMeeting.busy")
    : here
      ? t("call.expand")
      : cantAnswer
        ? t("connectAi.team.why", { name: start, why: cantAnswer })
        : start;
  return (
    <Button
      size="sm"
      variant="ghost"
      iconOnly
      icon={"call"}
      className="channel__icon"
      aria-label={label}
      title={label}
      aria-pressed={here}
      disabled={outside}
      onClick={() => {
        openCall(channelId);
        if (!here) void calls.start(channelId);
      }}
    />
  );
}
