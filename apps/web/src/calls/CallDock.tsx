import { useTranslation } from "react-i18next";
import { useCallState, useCalls } from "./CallProvider";
import { CallClock, CallControls, useStageMembers } from "./CallStage";
import { StripFaces } from "./ConversationCall";
import { useConversationName, useOpenCall } from "./conversation";

/**
 * The sidebar's foot while this tab is in a call, read wherever the person is: in the call and for how long, where and
 * who is in it (the whole of it opens the call's page), then the mic, the camera, the hand and Leave.
 */
export function CallDock() {
  const calls = useCalls();
  const channelId = useCallState((s) => (s.callId ? s.channelId : null));
  if (!calls || !channelId) return null;
  return <Dock channelId={channelId} />;
}

function Dock({ channelId }: { channelId: string }) {
  const { t } = useTranslation();
  const label = t("call.page.inCall");
  const status = useCallState((s) => s.status);
  const startedAt = useCallState((s) => s.startedAt);
  const place = useConversationName()(channelId);
  const openCall = useOpenCall();
  const { members, joining } = useStageMembers(channelId);
  return (
    <section className="call-dock" aria-label={label}>
      <button type="button" className="call-dock__where" title={t("call.back")} onClick={() => openCall(channelId)}>
        <span className="call-dock__line">
          <b>{label}</b>
          {status === "connected" ? (
            <CallClock since={startedAt} />
          ) : (
            <span className="call-clock">
              {status === "reconnecting" ? t("call.reconnecting") : t("call.connecting")}
            </span>
          )}
        </span>
        <span className="call-dock__line">
          <span className="call-dock__place">{place}</span>
          <StripFaces
            faces={[...members, ...joining].map((m) => ({
              key: m.identity,
              kind: m.kind,
              id: m.id,
              speaking: m.speaking || m.activity === "speaking",
            }))}
          />
        </span>
      </button>
      <CallControls compact />
    </section>
  );
}
