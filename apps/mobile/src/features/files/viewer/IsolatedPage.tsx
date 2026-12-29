import { isolatedPage } from "@agenteschat/client/lib/isolated-page";
import { useMemo, useReducer } from "react";
import { StyleSheet } from "react-native";
import { WebView } from "react-native-webview";
import { ISOLATED_WEB_VIEW, STORAGE_STANDINS } from "../../blocks/logic";
import { LoadFailed } from "../../shared/FirstUse";
import { useColors } from "../../shared/hooks";
import { documentPage } from "../document-preview";
import { PageBones } from "../PageBones";

/** Before a page's own head: the phone's width, and stand-ins for the storage a page here has none of. */
const PAGE_HEAD = `<meta name="viewport" content="width=device-width, initial-scale=1">${STORAGE_STANDINS}`;

/**
 * A page drawn as a page, apart from the app as everything an agent writes runs (ADR 0019: `ISOLATED_WEB_VIEW` with
 * `isolatedPage`'s policy: no network, cookies, storage or way off it), at the phone's width. On white, as a page is
 * when it sets no background of its own. `look`: the style of one whose HTML says nothing of how it reads, already at
 * the reader's text size: it stands on the app's own ground.
 */
export function IsolatedPage({
  html,
  failed,
  error,
  onRetry,
  look = "",
}: {
  /** Once it is here. */
  html: string | undefined;
  failed: boolean;
  error?: unknown;
  onRetry: () => void;
  look?: string;
}) {
  const c = useColors();
  const source = useMemo(
    () => (html !== undefined ? { html: isolatedPage(html, PAGE_HEAD + look) } : null),
    [html, look],
  );
  const [page, update] = useReducer(documentPage, "open");
  if (source === null) return failed ? <LoadFailed size="page" error={error} onRetry={onRetry} /> : <PageBones />;
  if (page === "failed") return <LoadFailed size="page" onRetry={() => update("retry")} />;
  return (
    <WebView
      key={page}
      source={source}
      {...ISOLATED_WEB_VIEW}
      {...(look ? { textZoom: 100 } : {})}
      startInLoadingState
      renderLoading={() => <PageBones cover />}
      onError={() => update("error")}
      onContentProcessDidTerminate={() => update("discarded")}
      onRenderProcessGone={(event) => update(event.nativeEvent.didCrash ? "error" : "discarded")}
      // iOS: the page scrolls under the home indicator and ends above it (a web view's own default is "never").
      contentInsetAdjustmentBehavior="automatic"
      style={[styles.fill, { backgroundColor: look ? c.bg : "#fff" }]}
    />
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
