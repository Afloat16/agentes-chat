import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The source with every run of white space as one space, for checks across a formatter's line breaks. */
const flat = (file: string) => readFileSync(join(import.meta.dir, "../../src", file), "utf8").replace(/\s+/g, " ");

test("letting a computer join on the phone says it will lend its internet, as the web's Let it join does", () => {
  const parts = flat("features/devices/parts.tsx");
  // Where the server says computers lend (a self-hosted server too), not only beside the workspace's own computer,
  // and not for a server box, which borrows (ADR 0237).
  expect(parts).toContain("const lends = joinLends(useDevices().data, os);");
  expect(parts).toContain('t("devices.shareInternetJoin")');
  // The devices list's card and the notice's card both show it.
  expect(parts).toContain("{joinFacts(t, r)} </Text> <JoinInternetLine os={r.os} />");
  expect(flat("features/devices/notices.tsx")).toContain(
    "{joinFacts(t, request)} </Text> <JoinInternetLine os={request.os} />",
  );
});
