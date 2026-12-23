import { describe, expect, test } from "bun:test";
import {
  askOf,
  connectAiHref,
  connectAiNow,
  endConnectAi,
  patchConnectAi,
  startConnectAi,
} from "../../src/features/ai/connect-flow";

describe("what the pages share", () => {
  test("a flow starts from its address, its key's maker the one asked for", () => {
    const ask = askOf({ agentId: "a1", intent: "api_key", provider: "openai", ready: "", from: ["m1", "m2"] });
    expect(ask).toEqual({ agentId: "a1", intent: "api_key", provider: "openai" });
    const id = startConnectAi(ask);
    expect(connectAiNow(id)).toMatchObject({
      ask,
      linked: [],
      pickedAgent: null,
      login: null,
      waited: false,
      key: { provider: "openai", custom: false, text: "" },
    });
    endConnectAi(id);
  });

  test("its pages change it; once it ends, nothing is kept and nothing changes it", () => {
    const id = startConnectAi({});
    const other = startConnectAi({ provider: "custom" });
    expect(other).not.toBe(id);
    expect(connectAiNow(other)?.key.custom).toBe(true);
    patchConnectAi(id, { pickedAgent: "a2" });
    patchConnectAi(id, (now) => ({ linked: [...now.linked, "a2"], key: { ...now.key, text: "sk-x" } }));
    expect(connectAiNow(id)).toMatchObject({ pickedAgent: "a2", linked: ["a2"], key: { text: "sk-x" } });
    endConnectAi(id);
    expect(connectAiNow(id)).toBeNull();
    patchConnectAi(id, { waited: true });
    expect(connectAiNow(id)).toBeNull();
    // Another flow (Connect an AI opened again from inside this one) keeps its own.
    expect(connectAiNow(other)?.key.custom).toBe(true);
    endConnectAi(other);
  });

  test("a page's address names its flow and how deep it is", () => {
    expect(connectAiHref("connect-3", 2, { page: "plans" })).toBe("/connect-ai/plans?s=connect-3&d=2");
    expect(connectAiHref("connect-3", 3, { page: "plan", choice: "chatgpt" })).toBe(
      "/connect-ai/plan?s=connect-3&d=3&choice=chatgpt",
    );
    expect(connectAiHref("connect-3", 2, { page: "key" })).toBe("/connect-ai/key?s=connect-3&d=2");
    expect(connectAiHref("connect-3", 2, { page: "have" })).toBe("/connect-ai/have?s=connect-3&d=2");
  });
});
