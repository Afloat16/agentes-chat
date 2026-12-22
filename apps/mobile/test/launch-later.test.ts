import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { inboxListFilter } from "@agenteschat/client/lib/notifications";
import { activityFilter } from "../src/features/activity/logic";
import { DRIVE_TOP } from "../src/features/drive/logic";

const src = (path: string) => readFileSync(join(import.meta.dir, "..", path), "utf8");

describe("what a launch leaves for after its first screen", () => {
  test("Metro requires a module where it is first used; what must run first is kept in order", () => {
    const metro = src("metro.config.js");
    expect(metro).toContain(
      "transform: { experimentalImportSupport: true, inlineRequires: true, nonInlinedRequires: NOT_INLINED },",
    );
    for (const name of [
      '"react"',
      '"react-native"',
      '"react-native-gesture-handler"',
      '"react-native-reanimated"',
      '"react-native-worklets"',
    ])
      expect(metro.slice(metro.indexOf("const NOT_INLINED"))).toContain(name);
  });

  test("on the iPhone's toolbar the Drive and Inbox sheets' lists are still read after the launch, by the screens' keys", () => {
    const tabs = src("app/(app)/(main,sheet)/(tabs)/_layout.tsx");
    // Only where the toolbar stands (elsewhere the roots drawn ahead read them), once the app is in view.
    expect(tabs).toContain("const docked = DOCK_HERE && !wide;");
    expect(tabs).toMatch(/\{docked \? \(\s*<AfterLaunch>\s*<SectionListsAhead \/>\s*<\/AfterLaunch>\s*\) : null\}/);
    // A leaf that draws nothing, with the screens' own hooks and keys.
    const leaf = tabs.slice(
      tabs.indexOf("const SectionListsAhead = memo(function SectionListsAhead() {"),
      tabs.indexOf("/** Material's navigation bar"),
    );
    expect(leaf).toContain("const orgId = useOrgId();");
    expect(leaf).toContain("useArtifacts(orgId, DRIVE_TOP);");
    expect(leaf).toContain("useDriveFolders(orgId);");
    expect(leaf).toContain('useNotifications(orgId, "all");');
    expect(leaf).toContain("return null;");
    // The Drive as its sheet opens: the top level, nothing searched, every type, by the same filters; its folders.
    expect(DRIVE_TOP).toEqual({ folderId: null });
    const drive = src("src/features/drive/DriveScreen.tsx");
    expect(drive).toContain("function DriveBody({ highlightId = null, folderId = null }");
    expect(drive).toContain('const [q, setQ] = useState("");');
    expect(drive).toContain('const [type, setType] = useState<DriveType>("all");');
    expect(drive).toContain("useMemo(() => driveListFilters(search, type, folderId), [search, type, folderId]);");
    expect(drive).toContain("const list = useArtifacts(orgId, filters);");
    expect(src("app/(app)/(main,sheet)/section/[name].tsx")).toContain(
      'if (name === "drive") return <DriveScreen highlightId={artifact} />;',
    );
    expect(src("src/features/drive/folders.tsx")).toContain("const folders = useDriveFolders(orgId);");
    // The sheet and both history views share the notifications already read after launch.
    for (const param of [undefined, "all", "requests", "proposals"])
      expect(inboxListFilter(activityFilter(param))).toBe("all");
    expect(inboxListFilter(activityFilter("waiting"))).toBe("waiting");
  });

  test("push registration, the Live Activity, the prefetch and the error reports' address wait for the app to be in view; the lightbox doesn't", () => {
    const push = src("src/providers/push.tsx");
    expect(push).toContain("const registering = ready && later;");
    // The notification the app was opened with still opens at once.
    expect(push).toContain("open(Notifications.getLastNotificationResponse());");
    expect(push.slice(push.indexOf("// A tapped notification opens its screen"))).toContain("}, [ready, api, qc]);");
    // Opened before the app's stacks are up (a tap that launches it), the screen still comes with the tabs under it
    // and the system's back: expo-router builds a stack that isn't up yet with only the pushed screen, without its
    // anchor. A tab's root needs none.
    expect(push).toContain("const anchor = landsOnRoot(to) ? undefined : { withAnchor: true };");
    expect(push).toContain("router.push(to, anchor)");
    expect(push).not.toContain('router.push(href ?? "/activity")');
    const work = src("src/features/live-activity/LiveActivityWork.tsx");
    expect(work).toContain("<AfterLaunch>\n      <LiveActivityRegistration />\n    </AfterLaunch>");
    expect(work).not.toContain('from "./useLiveActivity"');
    const app = src("app/(app)/_layout.tsx");
    const later = app.slice(app.indexOf("<AfterLaunch>"), app.indexOf("</AfterLaunch>"));
    expect(later).toContain("<AfterLaunchWork />");
    // The lightbox is mounted with the app (it draws nothing while closed): mounted later, it would register after a
    // sheet's own and open pictures behind that sheet.
    expect(later).not.toContain("<Lightbox />");
    expect(app).toContain("<Lightbox />\n      <AfterLaunch>");
    expect(app.slice(app.indexOf("function AfterLaunchWork()"))).toContain(
      "usePrefetchRecent(orgId, RECENT_PREFETCH, { whole: true });",
    );
    const root = src("app/_layout.tsx");
    expect(root).toContain("<AfterLaunch>\n        <ErrorReports />\n      </AfterLaunch>");
    expect(root.slice(root.indexOf("function Gate()"), root.indexOf("function ErrorReports()"))).not.toContain(
      "useAuthConfig()",
    );
  });
});
