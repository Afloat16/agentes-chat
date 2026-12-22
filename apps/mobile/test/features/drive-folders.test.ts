import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pushedByDefault } from "../main-stack";

const read = (path: string) => readFileSync(join(import.meta.dir, "../..", path), "utf8");
const APP = join(import.meta.dir, "../../app");

/** Every route file's address, as expo-router reads it: groups and `index` left out, a dynamic segment as `[x]`. */
function routePaths(): Map<string, string[]> {
  const paths = new Map<string, string[]>();
  for (const file of readdirSync(APP, { recursive: true, encoding: "utf8" })) {
    const name = file.split("/").at(-1) ?? "";
    if (!/\.tsx?$/.test(name) || name.startsWith("_layout") || name.startsWith("+")) continue;
    const segments = file
      .replace(/\.tsx?$/, "")
      .split("/")
      .filter((s) => !/^\(.*\)$/.test(s));
    if (segments.at(-1) === "index") segments.pop();
    const path = `/${segments.join("/")}`.replace(/\[[^\]]+\]/g, "[x]");
    paths.set(path, [...(paths.get(path) ?? []), file]);
  }
  return paths;
}

describe("the phone's Drive folders", () => {
  test("a folder is its own screen: the route passes it, the screen lists its folders, its path and its files", () => {
    expect(read("app/(app)/(main,sheet)/folder/[id].tsx")).toContain("return <DriveScreen key={id} folderId={id} />;");
    const screen = read("src/features/drive/DriveScreen.tsx");
    expect(screen).toContain("{here ? <FolderPath trail={trail} /> : null}");
    expect(screen).toContain(
      "<FolderRows folders={subfolders} onMenu={(f) => arrange.folderMenu(f, mayUpload)} more={mayUpload} />",
    );
    expect(screen).toContain('title={t("drive.folderEmptyTitle")}');
    // Uploads land in the folder shown.
    expect(screen).toContain("useDriveUpload(list.refetch, folderId)");
  });

  test("a long press on a file or a folder opens its actions, as the web's right click", () => {
    const screen = read("src/features/drive/DriveScreen.tsx");
    expect(screen).toContain("onPress: () => arrange.newFolder(folderId)");
    expect(screen).toContain("useLatest((x: Artifact, open: () => void) => arrange.fileMenu(x, open, mayUpload))");
    expect(screen).toContain("onLongPress={fileMenu}");
    const folders = read("src/features/drive/folders.tsx");
    expect(folders).toContain("onLongPress={() => onMenu(f)}");
    for (const label of [
      "artifacts.openFile",
      "share.button",
      "mobile.files.sendCopy",
      "drive.rename",
      "drive.moveToMenu",
    ]) {
      expect(folders).toContain(`label: t("${label}")`);
    }
    // Compartilhar opens who sees it, as the web's right click does.
    expect(folders).toContain('onPress: () => router.push({ pathname: "/file-share", params: { id: a.id } })');
    // A private card: a lock beside who made it; its tap says who sees it, never a line of its own.
    const card = read("src/features/drive/DriveCard.tsx");
    expect(card).toContain('const who = whoSees(t, a, dir.nameOf, useMeId() ?? "");');
    expect(card).toContain(
      'useInfoHint({ name: who ?? "", text: who ?? "", icon: "lock", size: 12, variant: "footnote" })',
    );
    expect(card).toContain("{who ? lock.button : null}");
    expect(card).toContain('t("mobile.drive.by", { name: author, when: when.short(a.updatedAt) })');
    expect(card).not.toMatch(/>\s*\{who\}\s*</);
    expect(folders).toContain('label: t("artifacts.delete")');
    expect(folders).toContain('label: t("drive.openFolder")');
    expect(folders).toContain("folderAndInside(all, movingFolder)");
  });
});

describe("the Drive is a tab (ADR 0035, addendum of 2026-11-29)", () => {
  test("the top level is the tab's root; a folder is pushed over the tabs, and /drive is only ever the tab", () => {
    const screen = read("src/features/drive/DriveScreen.tsx");
    expect(screen).toMatch(/if \(folderId\)\s*return \(\s*<PushedLargeTitle/);
    const folders = read("src/features/drive/folders.tsx");
    expect(folders).toContain('router.push({ pathname: "/folder/[id]", params: { id } })');
    expect(folders).toContain(
      'router.dismissTo(id ? { pathname: "/folder/[id]", params: { id } } : { pathname: "/drive" });',
    );
    expect(read("src/features/files/source.ts")).toContain(
      'router.navigate({ pathname: "/drive", params: { artifact: a.id } });',
    );
    // Pushed as every screen is: its bar, the back button, the list scrolling under the bar.
    expect(pushedByDefault("folder/[id]")).toBe(true);
    const paths = routePaths();
    expect(paths.get("/drive")).toEqual([join("(app)", "(main,sheet)", "(tabs)", "drive", "index.tsx")]);
    expect(paths.get("/folder/[x]")).toEqual([join("(app)", "(main,sheet)", "folder", "[id].tsx")]);
    expect([...paths].filter(([, files]) => files.length > 1)).toEqual([]);
  });
});
