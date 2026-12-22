import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const src = (path: string) => readFileSync(join(import.meta.dir, "../../src", path), "utf8");

describe("the Vault's screens", () => {
  test("a page that didn't load offers to try again", () => {
    for (const file of [
      "features/vault/VaultScreen.tsx",
      "features/vault/VaultItemScreen.tsx",
      "features/vault/VaultAccessScreen.tsx",
      "features/vault/VaultConnectScreen.tsx",
      "features/vault/VaultConnectionScreen.tsx",
    ]) {
      const s = src(file);
      expect({ file, retry: s.includes("<LoadFailed onRetry=") }).toEqual({ file, retry: true });
      expect({ file, bare: s.includes('<Note icon="x">{t("common.loadFailed")}') }).toEqual({ file, bare: false });
    }
  });

  test("leaving a form with changes not saved asks first, and a finished save or delete doesn't", () => {
    for (const file of [
      "features/vault/VaultItemScreen.tsx",
      "features/vault/VaultAccessScreen.tsx",
      "features/vault/VaultEnvScreen.tsx",
      "features/vault/VaultNewScreen.tsx",
    ]) {
      const s = src(file);
      expect({ file, guard: s.includes("useUnsavedGuard(") }).toEqual({ file, guard: true });
      expect({ file, leave: s.includes("leave();") }).toEqual({ file, leave: true });
    }
  });
});

describe("the Vault's flows are real navigation", () => {
  test("Import .env is two pushed screens: the review is its own route, the keys handed over in a draft", () => {
    const env = src("features/vault/VaultEnvScreen.tsx");
    // No step swapped in place: the paste step pushes the review, the system's back comes back to the paste.
    expect(env).not.toContain("if (!file)");
    expect(env).toContain("openEnvDraft({ file: parsed, scope: asked, leave });");
    expect(env).toContain("router.push(vaultHref.envReview as never);");
    // No drawn way back ("Import another"): the system's back is it.
    expect(env).not.toContain('t("vault.import.another")');
    // Saved, the whole flow closes back to the Vault without asking about the paste.
    expect(env).toContain("draft.leave();");
    expect(env).toContain("router.dismissTo(vaultHref.list as never);");
    // The review takes the draft as it opens and drops it as it closes; without one it starts over.
    expect(env).toContain("const [draft] = useState(envDraftNow);");
    expect(env).toContain("useEffect(() => () => closeEnvDraft(draft), [draft]);");
    const route = readFileSync(
      join(import.meta.dir, "../../app/(app)/(main,sheet)/settings/vault-env-review.tsx"),
      "utf8",
    );
    expect(route).toContain("<VaultEnvReviewScreen />");
  });
});

describe("the search tab", () => {
  test("a search that failed says so with a retry, never as nothing found", () => {
    const results = src("features/search/SearchResults.tsx");
    expect(results).toContain("const failed = words && hits.isError && !hits.data;");
    expect(results).toContain("{failed ? <LoadFailed onRetry={() => void hits.refetch()} /> : null}");
    expect(results).toContain("{words && !failed && isEmpty(r) && settingItems.length === 0 && !hits.isFetching ? (");
  });
});
