import { describe, expect, test } from "bun:test";
import { approvalTitle } from "@agenteschat/client/lib/approval-words";
import { APPROVAL_STATES } from "../../src/features/preview/approval-states";
import { translator } from "./fixtures";

describe("the approval card's preview (preview/kit/approval)", () => {
  test("the requests are the real kinds: the app's own tool, a connector's change, the agent's own request", async () => {
    const pt = await translator("pt-BR");
    const [own, connector, asked] = APPROVAL_STATES.map((s) => s.approval);
    expect(own?.connector ?? null).toBeNull();
    expect(approvalTitle(pt, own ?? ({} as never))).toBe("Executar um comando");
    expect(connector?.connector).toBe("github");
    expect(approvalTitle(pt, connector ?? ({} as never))).toBe("Atualizar a descrição do PR #128");
    // `request_approval` (ADR 0126): the agent's summary is the server's title, its details what it will do.
    expect(asked?.tool).toBe("request_approval");
    expect(asked?.params).toEqual({ summary: asked?.title, details: asked?.detail });
  });
});
