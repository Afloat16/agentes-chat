import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const src = (file: string) => readFileSync(join(import.meta.dir, "../../src", file), "utf8");
/** The source with every run of white space as one space, for checks across a formatter's line breaks. */
const flat = (file: string) => src(file).replace(/\s+/g, " ");

describe("a list that didn't load says so, with the way to ask again", () => {
  test("coming back on a network reads again what went stale, and requests still go out with none", () => {
    const query = flat("providers/query.ts");
    expect(query).toContain("onlineManager.setEventListener((setOnline) => {");
    expect(query).toContain("Network.addNetworkStateListener((state) => setOnline(state.isConnected !== false))");
    expect(query).toContain("void Network.getNetworkStateAsync()");
    expect(query).toContain("return () => sub.remove();");
    expect(query).toContain("bindOnlineToNetwork(); return new LiveQueryClient(");
    // Nothing waits paused for a network: a screen still says it couldn't load, a change still says it failed.
    expect(query).toContain('refetchOnWindowFocus: false, networkMode: "always", }');
    expect(query).toContain('mutations: { retry: 0, networkMode: "always" }');
  });
});
