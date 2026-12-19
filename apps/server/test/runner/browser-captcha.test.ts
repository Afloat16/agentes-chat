import { beforeEach, describe, expect, test } from "bun:test";
import type { BrowserCaptchaApplyRequest, BrowserCaptchaKind } from "@agenteschat/adapters/machine-protocol";
import type { StreamSocket } from "../../runner/browser";
import {
  applyCaptcha,
  CAPTCHA_BINDING_MS,
  type CaptchaBridge,
  type CaptchaObservation,
  captchaFingerprint,
  detectCaptcha,
  SENDABLE,
} from "../../runner/browser-captcha";

const TOKEN = "fake-solution-token-not-for-output";
/** The browser's own identity, and the different one a provider solved under. */
const BROWSER_USER_AGENT = "Mozilla/5.0 (FakeBrowser; fixture)";
const USER_AGENT = "Mozilla/5.0 (FakeProviderSolver; fixture)";
const TIMING = { answerMs: 200, settleMs: 0, pollMs: 5 };
const PAGE = "https://shop.example.com/checkout";

type Candidate = {
  kind: BrowserCaptchaKind;
  sitekey: string;
  action?: string;
  providerUrl?: string;
  providerObjectId?: string;
  submit?: true;
  applicable: boolean;
  cleared?: boolean;
  instance?: string;
  response?: { objectId?: string };
};
type Frame = { id: string; loaderId: string; url: string };
type Call = { method: string; params: Record<string, unknown> };

const candidates = new Map<string, Candidate[]>();
const fields = new Map<string, { nodeId: number; instance?: string }>();
const frames: Frame[] = [
  { id: "top", loaderId: "document-1", url: PAGE },
  { id: "provider", loaderId: "provider-document-1", url: "https://challenges.cloudflare.com/turnstile/v0/api" },
];

let page: CaptchaPage;
let now = 100_000;
let widgetObject = 500;
let widgetNode = 50;

class CaptchaPage implements StreamSocket {
  calls: Call[] = [];
  sentTokens: unknown[] = [];
  closed = false;
  userAgents: unknown[] = [];
  userAgent = BROWSER_USER_AGENT;
  /** A browser where the override doesn't take. */
  ignoresOverride = false;
  /** Whether the widget's form is one the runner may send. */
  sendable = true;
  submissions = 0;
  /** What the target does once the form is sent: after `answerAfter` reads, a new document or a changed field. */
  answer: "navigate" | "change" | "none" = "navigate";
  answerAfter = 0;
  answered = false;
  reads = 0;
  private submitted() {
    this.submissions++;
    if (this.answer === "none") return;
    const settle = () => {
      if (this.answer === "navigate") frames[0] = { ...(frames[0] as Frame), loaderId: "document-2" };
      else this.answered = true;
    };
    if (this.answerAfter === 0) settle();
    else this.onRead = () => this.reads >= this.answerAfter && settle();
  }
  private onRead: () => void = () => {};
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {}
  send(data: string) {
    const call = JSON.parse(data) as Call & { id: number };
    this.calls.push(call);
    let result: Record<string, unknown> = {};
    switch (call.method) {
      case "Page.getFrameTree": {
        if (this.submissions > 0) {
          this.reads++;
          this.onRead();
        }
        const make = (f: Frame): unknown => ({
          frame: { ...f, ...(f.id === "top" ? { childFrames: frames.slice(1).map(make) } : {}) },
        });
        result = { frameTree: make(frames[0] as Frame) };
        break;
      }
      case "Page.createIsolatedWorld":
        result = { executionContextId: 1 };
        break;
      case "Network.setUserAgentOverride":
        this.userAgents.push(call.params.userAgent);
        if (!this.ignoresOverride) this.userAgent = String(call.params.userAgent) || BROWSER_USER_AGENT;
        break;
      case "Runtime.callFunctionOn": {
        const id = String(call.params.objectId);
        if (String(call.params.functionDeclaration).includes("providerFrame") && !call.params.arguments) {
          result = { result: { objectId: "discovery-array" } };
          break;
        }
        if (id === "discovery-result") {
          result = { result: { objectId: "discovery-array" } };
          break;
        }
        if (call.params.arguments) {
          const declaration = String(call.params.functionDeclaration);
          if (declaration.includes('setAttribute("data-agentes-captcha-instance"')) {
            const f = fields.get(id);
            if (f) f.instance = String((call.params.arguments as { value?: unknown }[])[0]?.value ?? "");
            result = { result: { value: true } };
            break;
          }
        }
        const declaration = String(call.params.functionDeclaration);
        if (!call.params.arguments && declaration.includes("cc-")) {
          result = { result: { value: this.sendable } };
          break;
        }
        if (!call.params.arguments && declaration.includes("this.value === ''")) {
          result = { result: { value: id === "form-0" ? false : this.answered } };
          break;
        }
        if (id === "recaptcha-api") {
          this.sentTokens.push(call.params.functionDeclaration, call.params.arguments);
          const sent = (call.params.arguments as { value?: unknown }[] | undefined)?.some((arg) => arg.value === TOKEN);
          if (sent) this.submitted();
          result = { result: { value: sent } };
          break;
        }
        const f = fields.get(id);
        const args = call.params.arguments as { value?: unknown }[] | undefined;
        this.sentTokens.push(args?.[0]?.value);
        const written = !!f && f.instance === widgetInstance && args?.[0]?.value === TOKEN;
        if (written && declaration.includes("requestSubmit")) this.submitted();
        result = { result: { value: written } };
        break;
      }
      case "Runtime.evaluate": {
        const expression = String(call.params.expression);
        if (expression === "navigator.userAgent") result = { result: { value: this.userAgent } };
        else if (expression === "window.grecaptcha") result = { result: { objectId: "recaptcha-api" } };
        else if (expression === "document.forms[0]") result = { result: { objectId: "form-0" } };
        else if (expression === "document.readyState") result = { result: { value: "complete" } };
        else if (expression.startsWith("document.forms.length === 1")) result = { result: { value: this.sendable } };
        else if (expression.includes("window.grecaptcha.execute")) {
          this.sentTokens.push(expression);
          result = { result: { value: expression.includes(TOKEN) } };
        } else {
          result = { result: { objectId: "discovery-result" } };
        }
        break;
      }
      case "Runtime.getProperties": {
        const objectId = String(call.params.objectId);
        if (objectId === "discovery-array") {
          result = {
            result: [
              {
                name: "0",
                value: { type: "boolean", value: (candidates.get("top") ?? []).some((item) => !!item.providerUrl) },
              },
              ...(candidates.get("top") ?? []).map((_, index) => ({
                name: String(index + 1),
                value: { type: "object", objectId: `candidate-${index}` },
              })),
            ],
          };
          break;
        }
        const index = Number(objectId.replace("candidate-", ""));
        const c = Number.isInteger(index) ? candidates.get("top")?.[index] : undefined;
        if (!c) break;
        result = {
          result: Object.entries(c).map(([name, value]) => ({
            name,
            value: value && typeof value === "object" ? { type: "object", ...value } : { type: typeof value, value },
          })),
        };
        break;
      }
    }
    queueMicrotask(() => this.onmessage?.({ data: JSON.stringify({ id: call.id, result }) }));
  }
  close() {
    this.closed = true;
    this.onclose?.();
  }
}

let widgetInstance = "";
const bridge: CaptchaBridge = {
  open: () => ({
    wsUrl: "ws://127.0.0.1:9222/devtools/page/tab-1",
    connect: () => {
      queueMicrotask(() => page.onopen?.());
      return page;
    },
  }),
};

function candidate(kind: BrowserCaptchaKind = "turnstile"): Candidate {
  return {
    kind,
    sitekey: `${kind}-site-key`,
    ...(kind === "recaptcha_v3" ? { action: "checkout", submit: true } : {}),
    ...(kind === "turnstile"
      ? { providerUrl: frames[1]?.url }
      : kind === "recaptcha_v2"
        ? { providerUrl: "https://www.google.com/recaptcha/api2/anchor" }
        : kind === "hcaptcha_standard"
          ? { providerUrl: "https://newassets.hcaptcha.com/captcha/v1/checkbox" }
          : {}),
    applicable: true,
    cleared: false,
    response: { objectId: String(widgetObject) },
    ...(kind === "recaptcha_v3" ? {} : { providerObjectId: "provider-object" }),
  };
}

function fixture(kind: BrowserCaptchaKind = "turnstile") {
  const c = candidate(kind);
  if (c.providerUrl && kind !== "turnstile" && frames[1]) frames[1] = { ...frames[1], url: c.providerUrl };
  candidates.set("top", [c]);
  fields.set(String(widgetObject), { nodeId: widgetNode });
}

async function observation(): Promise<CaptchaObservation> {
  const found = await detectCaptcha({ bridge, targetId: "tab-1", allowed: () => true, now: () => now });
  expect(found.status).toBe("detected");
  if (found.status !== "detected") throw new Error("not detected");
  widgetInstance = found.observation.descriptor.widget.id;
  const c = candidate(found.observation.descriptor.kind);
  c.instance = widgetInstance;
  candidates.set("top", [c]);
  return found.observation;
}

function request(o: CaptchaObservation, patch: Partial<BrowserCaptchaApplyRequest> = {}): BrowserCaptchaApplyRequest {
  return {
    attemptId: "attempt-1",
    expectedFingerprint: o.descriptor.widget.fingerprint,
    widgetId: o.descriptor.widget.id,
    token: TOKEN,
    userAgent: USER_AGENT,
    expiresAt: now + 60_000,
    ...patch,
  };
}

beforeEach(() => {
  now = 100_000;
  widgetObject = 500;
  widgetNode = 50;
  widgetInstance = "";
  candidates.clear();
  fields.clear();
  frames[0] = { id: "top", loaderId: "document-1", url: PAGE };
  frames[1] = {
    id: "provider",
    loaderId: "provider-document-1",
    url: "https://challenges.cloudflare.com/turnstile/v0/api",
  };
  page = new CaptchaPage("ws://127.0.0.1:9222/devtools/page/tab-1");
});

describe("structured CAPTCHA detection", () => {
  for (const kind of ["turnstile", "hcaptcha_standard", "recaptcha_v2", "recaptcha_v3"] as const) {
    test(`detects ${kind} from its live widget and bounds the descriptor`, async () => {
      fixture(kind);
      const found = await detectCaptcha({ bridge, targetId: "tab-1", allowed: () => true, now: () => now });
      expect(found.status).toBe("detected");
      if (found.status !== "detected") return;
      expect(found.observation.descriptor.kind).toBe(kind);
      expect(found.observation.descriptor.origin).toBe("https://shop.example.com");
      expect(found.observation.descriptor.widget.expiresAt).toBe(now + CAPTCHA_BINDING_MS);
      expect(found.observation.descriptor.widget.fingerprint).toHaveLength(64);
      expect(Buffer.byteLength(JSON.stringify(found.observation.descriptor))).toBeLessThan(4096);
      expect(JSON.stringify(found)).not.toContain(TOKEN);
    });
  }

  test("distinguishes no challenge, provider residue and several supported widgets", async () => {
    expect(await detectCaptcha({ bridge, targetId: "tab-1", allowed: () => true })).toEqual({ status: "none" });
    fixture();
    candidates.set("top", [{ ...candidate(), applicable: false }]);
    expect(await detectCaptcha({ bridge, targetId: "tab-1", allowed: () => true })).toMatchObject({
      status: "unsupported",
      kind: "turnstile",
    });
    fixture();
    const second = candidate("recaptcha_v3");
    second.response = { objectId: "501" };
    fields.set("501", { nodeId: 51 });
    candidates.set("top", [candidate(), second]);
    expect(await detectCaptcha({ bridge, targetId: "tab-1", allowed: () => true })).toMatchObject({
      status: "ambiguous",
      kind: "turnstile",
    });
  });

  test("a cross-origin frame or near-match host is not trusted as the live provider frame", async () => {
    fixture();
    frames[1] = { ...(frames[1] as Frame), url: "https://challenges.cloudflare.com.example.net/turnstile/v0/api" };
    expect(await detectCaptcha({ bridge, targetId: "tab-1", allowed: () => true })).toMatchObject({
      status: "unsupported",
      kind: "turnstile",
    });
    frames[1] = { ...(frames[1] as Frame), url: "https://other.example.net/turnstile/v0/api" };
    expect(await detectCaptcha({ bridge, targetId: "tab-1", allowed: () => true })).toMatchObject({
      status: "unsupported",
      kind: "turnstile",
    });
  });
});

test("application writes only the marked live response field, sends its form once and never returns its text", async () => {
  fixture();
  const o = await observation();
  const result = await applyCaptcha({ bridge, timing: TIMING, observation: o, request: request(o) });
  expect(result).toEqual({ status: "applied", submission: "navigated" });
  expect(JSON.stringify(result)).not.toContain(TOKEN);
  expect(JSON.stringify(result)).not.toContain(USER_AGENT);
  expect(page.sentTokens).toEqual([TOKEN]);
  expect(page.submissions).toBe(1);
  expect(page.closed).toBe(true);
});

test("hCaptcha solved under another user agent is applied under that agent, which is then removed", async () => {
  fixture("hcaptcha_standard");
  const o = await observation();
  const result = await applyCaptcha({ bridge, timing: TIMING, observation: o, request: request(o) });
  expect(result).toEqual({ status: "applied", submission: "navigated" });
  expect(page.userAgents).toEqual([USER_AGENT, ""]);
  expect(page.userAgent).toBe(BROWSER_USER_AGENT);
  expect(page.submissions).toBe(1);
  expect(JSON.stringify(result)).not.toContain(USER_AGENT);
  expect(JSON.stringify(result)).not.toContain(TOKEN);
});

for (const kind of ["turnstile", "hcaptcha_standard", "recaptcha_v2", "recaptcha_v3"] as const) {
  test(`${kind}: the provider's user agent is set before application and restored after it`, async () => {
    fixture(kind);
    const o = await observation();
    expect(await applyCaptcha({ bridge, timing: TIMING, observation: o, request: request(o) })).toMatchObject({
      status: "applied",
    });
    expect(page.userAgents).toEqual([USER_AGENT, ""]);
    const set = page.calls.findIndex((c) => c.method === "Network.setUserAgentOverride");
    const written = page.calls.findIndex((c) => JSON.stringify(c.params.arguments ?? []).includes(TOKEN));
    expect(set).toBeGreaterThan(-1);
    expect(set).toBeLessThan(written);
    expect(page.submissions).toBe(1);
  });
}

test("without a provider user agent the browser's identity is left alone", async () => {
  fixture("hcaptcha_standard");
  const o = await observation();
  const result = await applyCaptcha({
    bridge,
    timing: TIMING,
    observation: o,
    request: request(o, { userAgent: undefined }),
  });
  expect(result).toEqual({ status: "applied", submission: "navigated" });
  expect(page.userAgents).toEqual([]);
});

test("a user agent the browser won't take refuses before the artifact is written, and is still restored", async () => {
  fixture("hcaptcha_standard");
  const o = await observation();
  page.ignoresOverride = true;
  const result = await applyCaptcha({ bridge, timing: TIMING, observation: o, request: request(o) });
  expect(result).toEqual({ status: "refused", reason: "user_agent" });
  expect(page.sentTokens).toEqual([]);
  expect(page.submissions).toBe(0);
  expect(page.userAgents).toEqual([USER_AGENT, ""]);
});

test("a form a person must send is refused before the user agent changes or the artifact is written", async () => {
  for (const kind of ["hcaptcha_standard", "recaptcha_v3"] as const) {
    fixture(kind);
    const o = await observation();
    page.sendable = false;
    expect(await applyCaptcha({ bridge, timing: TIMING, observation: o, request: request(o) })).toEqual({
      status: "refused",
      reason: "form",
    });
    expect(page.sentTokens).toEqual([]);
    expect(page.submissions).toBe(0);
    expect(page.userAgents).toEqual([]);
    page = new CaptchaPage("ws://127.0.0.1:9222/devtools/page/tab-1");
    frames[0] = { id: "top", loaderId: "document-1", url: PAGE };
  }
});

describe("which forms the runner may send", () => {
  const sendable = new Function(`return ${SENDABLE}`)() as (form: unknown) => { submitter: unknown } | null;
  const form = (label: string) => {
    const button = {
      tagName: "BUTTON",
      type: "submit",
      disabled: false,
      value: "",
      textContent: label,
      getAttribute: () => null,
    };
    const field = { tagName: "INPUT", type: "text", disabled: false, getAttribute: () => null };
    return { tagName: "FORM", isConnected: true, elements: [field, button] };
  };

  test("a form whose button pays, buys or deletes is left to a person, in any of the app's languages", () => {
    for (const label of [
      "Pay now",
      "Pagar",
      "Finalizar compra",
      "Excluir conta",
      "Apagar",
      "Eliminar cuenta",
      "Borrar",
      "Bezahlen",
      "Kaufen",
      "Löschen",
      "Payer",
      "Acheter",
      "Supprimer",
      "Acquista",
      "Fazer pedido",
      "Hacer pedido",
      "Deletar conta",
      "Cancelar assinatura",
      "Kündigen",
      "Jetzt zahlen",
      "Faire un don",
      "Contratar",
    ]) {
      expect(sendable(form(label))).toBeNull();
    }
  });

  test("an ordinary form is sent", () => {
    for (const label of ["Send", "Enviar", "Entrar", "Continuar", "Absenden", "Envoyer", "Sign in", "Next page"]) {
      expect(sendable(form(label))).not.toBeNull();
    }
  });
});

describe("the target's answer to the one submission", () => {
  test("a new document that arrives after a few reads is waited for, without sending again", async () => {
    fixture("hcaptcha_standard");
    const o = await observation();
    page.answerAfter = 5;
    expect(await applyCaptcha({ bridge, timing: TIMING, observation: o, request: request(o) })).toEqual({
      status: "applied",
      submission: "navigated",
    });
    expect(page.reads).toBeGreaterThanOrEqual(5);
    expect(page.submissions).toBe(1);
  });

  test("a field the page empties or replaces without a new document is a changed page", async () => {
    fixture("hcaptcha_standard");
    const o = await observation();
    page.answer = "change";
    page.answerAfter = 3;
    expect(await applyCaptcha({ bridge, timing: TIMING, observation: o, request: request(o) })).toEqual({
      status: "applied",
      submission: "changed",
    });
    expect(page.submissions).toBe(1);
  });

  test("no answer within the bounded wait is unchanged: the old widget is not read as a rejection", async () => {
    fixture("hcaptcha_standard");
    const o = await observation();
    page.answer = "none";
    const started = Date.now();
    expect(await applyCaptcha({ bridge, timing: TIMING, observation: o, request: request(o) })).toEqual({
      status: "applied",
      submission: "unchanged",
    });
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(page.submissions).toBe(1);
    expect(page.userAgents).toEqual([USER_AGENT, ""]);
  });
});

test("changed tab, document, origin, sitekey and widget refuse without leaking the artifact", async () => {
  const cases: { reason: "document" | "origin" | "sitekey" | "widget"; change: (o: CaptchaObservation) => void }[] = [
    {
      reason: "document",
      change: () => {
        frames[0] = { ...(frames[0] as Frame), loaderId: "document-2" };
      },
    },
    {
      reason: "origin",
      change: () => {
        frames[0] = { ...(frames[0] as Frame), url: "https://other.example.com/checkout" };
      },
    },
    {
      reason: "sitekey",
      change: () => {
        const c = candidate();
        c.sitekey = "another-site-key";
        c.instance = widgetInstance;
        candidates.set("top", [c]);
      },
    },
    {
      reason: "widget",
      change: () => {
        const c = candidate();
        c.instance = "another-widget";
        candidates.set("top", [c]);
      },
    },
  ];
  for (const c of cases) {
    fixture();
    const o = await observation();
    c.change(o);
    expect(await applyCaptcha({ bridge, timing: TIMING, observation: o, request: request(o) })).toEqual({
      status: "stale",
      reason: c.reason,
    });
  }
});

test("reCAPTCHA v3 supplies its artifact to the action-bound submit handler, not an isolated-world write", async () => {
  fixture("recaptcha_v3");
  const o = await observation();
  const result = await applyCaptcha({ bridge, timing: TIMING, observation: o, request: request(o) });
  expect(result).toEqual({ status: "applied", submission: "navigated" });
  expect(JSON.stringify(result)).not.toContain(TOKEN);
  expect(page.submissions).toBe(1);
  const [expression, args] = page.sentTokens;
  expect(String(expression)).toContain("key !== sitekey || options.action !== action");
  expect(JSON.stringify(args)).toContain(TOKEN);
  expect(String(expression)).toContain("document.forms[0].requestSubmit()");
  expect(String(expression)).toContain("api.execute = execute");
  expect(page.userAgents).toEqual([USER_AGENT, ""]);
});

test("the fingerprint binds both the structured challenge and its random instance, not the token", () => {
  const base = { kind: "turnstile" as const, origin: "https://shop.example.com", pageUrl: PAGE, sitekey: "site-key" };
  expect(captchaFingerprint(base, "widget-1")).not.toBe(captchaFingerprint(base, "widget-2"));
  expect(captchaFingerprint(base, "widget-1")).not.toBe(
    captchaFingerprint({ ...base, sitekey: "other-site-key" }, "widget-1"),
  );
  expect(captchaFingerprint(base, "widget-1")).toHaveLength(64);
  expect(JSON.stringify(captchaFingerprint(base, "widget-1"))).not.toContain(TOKEN);
});

test("two detections of the same challenge receive different instance fingerprints", async () => {
  fixture();
  const first = await detectCaptcha({ bridge, targetId: "tab-1", allowed: () => true });
  fixture();
  const second = await detectCaptcha({ bridge, targetId: "tab-1", allowed: () => true });
  expect(first.status).toBe("detected");
  expect(second.status).toBe("detected");
  if (first.status !== "detected" || second.status !== "detected") return;
  expect(first.observation.descriptor.widget.id).not.toBe(second.observation.descriptor.widget.id);
  expect(first.observation.descriptor.widget.fingerprint).not.toBe(second.observation.descriptor.widget.fingerprint);
});

test("a hidden response field with a cleared provider frame is cleared, while a visible challenge remains detected", async () => {
  fixture();
  candidates.set("top", [{ ...candidate(), applicable: false, cleared: true, providerUrl: undefined }]);
  expect(await detectCaptcha({ bridge, targetId: "tab-1", allowed: () => true })).toEqual({ status: "cleared" });
  fixture();
  expect(await detectCaptcha({ bridge, targetId: "tab-1", allowed: () => true })).toMatchObject({ status: "detected" });
});

test("a unique document-level response field belongs to the live widget; several are ambiguous", async () => {
  fixture("recaptcha_v2");
  expect(await detectCaptcha({ bridge, targetId: "tab-1", allowed: () => true })).toMatchObject({ status: "detected" });
  fixture("recaptcha_v2");
  const first = candidate("recaptcha_v2");
  const second = candidate("recaptcha_v2");
  second.response = { objectId: "501" };
  fields.set("501", { nodeId: 51 });
  candidates.set("top", [first, second]);
  expect(await detectCaptcha({ bridge, targetId: "tab-1", allowed: () => true })).toMatchObject({
    status: "ambiguous",
    kind: "recaptcha_v2",
  });
});
