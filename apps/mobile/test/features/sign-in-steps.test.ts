import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const src = (file: string) => readFileSync(join(import.meta.dir, "../../src", file), "utf8");
/** The source with every run of white space as one space, for checks across a formatter's line breaks. */
const flat = (file: string) => src(file).replace(/\s+/g, " ");

describe("the screens before the app never leave anyone without a way on", () => {
  test("a new password's link: only the link itself expired says so, anything else keeps the form", () => {
    const reset = flat("features/auth/ResetPasswordScreen.tsx");
    expect(reset).toContain('const LINK_GONE = new Set(["INVALID_TOKEN", "USER_NOT_FOUND"]);');
    expect(reset).toContain('if (refused.code && LINK_GONE.has(refused.code)) setState("expired");');
    expect(reset).toContain(
      'else setError(refused.status ? refusalText(t, refused) : t("mobile.auth.errors.network"));',
    );
    expect(reset).toContain('setError(t(network ? "mobile.auth.errors.network" : "mobile.auth.errors.generic"));');
    // The thrown case never says the link expired.
    const thrown = reset.slice(reset.indexOf("} catch (e) {"), reset.indexOf("} finally {"));
    expect(thrown).not.toContain('setState("expired")');
    // A way out on every state, as a connect link has: no back drawn on the sky (the system's is there when a screen
    // is under it), and "Not now" on the form, the sign-in on the others.
    expect(reset).toContain('const leave = () => landOn(session.signedIn ? "/" : "/sign-in");');
    expect(reset).not.toContain("onBack=");
    expect(reset).toContain('{pending ? null : <Quiet label={t("mobile.auth.connect.notNow")} onPress={leave} />}');
    expect(reset.match(/label=\{t\("mobile\.reset\.toSignIn"\)\} onPress=\{toSignIn\}/g)?.length).toBe(2);
    // An expired link says what to do for a new one, with the sign-in's own words for the way there.
    expect(reset).toContain('subtitle={t("mobile.reset.expiredLead", { forgot: t("auth.forgotPassword") })}');
  });
});
