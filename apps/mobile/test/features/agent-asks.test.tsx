import { describe, expect, test } from "bun:test";
import { generateSecretKeyPair } from "@agenteschat/adapters/secret-box";
import { ApiError, type Approval, type SecretRequest } from "@agenteschat/client";
import { useState } from "react";
import {
  ADA_ID,
  asked,
  controls,
  ENG_ID,
  field,
  on,
  press,
  pressable,
  seedState,
  show,
  type,
  until,
  words,
} from "../render";
import { approval } from "./fixtures";

const { OfferApprovals } = await import("../../src/features/ai/OfferApprovals");
const { ReturnsSheet } = await import("../../src/features/chat/Returns");
const { SheetHostProvider } = await import("../../src/features/shared/SheetHost");
const { Button } = await import("../../src/ui");
const { SecretCard } = await import("../../src/features/chat/SecretCard");

describe("the digest of what waits for me", () => {
  const merge = (id: string, over: Partial<Approval> = {}) => approval({ id, agentId: ADA_ID, routine: true, ...over });
  const digest = (digest: boolean) => (
    <OfferApprovals card={{ kind: "approvals", forUserId: null, approvalIds: ["a", "b", "c"], why: "", digest }} />
  );

  test("one tap approves the requests the server calls routine, and tells it to take no others", async () => {
    const approvals = [merge("a"), merge("b"), merge("c", { routine: false })];
    const { state } = await show(digest(true), { state: Object.assign(seedState(), { approvals }) });
    await press(/^Approve/);
    expect(asked(state, "approvals.decideMany").map((args) => args.slice(1))).toEqual([
      [["a", "b"], "approve", "routine"],
    ]);
  });

  test("a card an agent posted when asked is no digest: its requests are read one by one", async () => {
    const approvals = [merge("a"), merge("b"), merge("c")];
    await show(digest(false), { state: Object.assign(seedState(), { approvals }) });
    expect(pressable(/^Approve/)).toBeNull();
  });
});

const { publicKey } = await generateSecretKeyPair();

describe("a secret an agent asks for", () => {
  const request: SecretRequest = {
    id: "s1",
    agentId: ADA_ID,
    channelId: ENG_ID,
    threadId: null,
    messageId: "m-s1",
    requestedForUserId: "u-walter",
    name: "DEPLOY_KEY",
    label: "Pages",
    purpose: "to publish the site",
    target: { kind: "env" },
    machineId: null,
    publicKey,
    status: "pending",
    expiresAt: new Date(Date.now() + 900_000).toISOString(),
    deliveredAt: null,
    removed: false,
  } as SecretRequest;

  /** The request answered with this when what was typed is sent, and how the server has it by then. */
  const sent = async (refusal: ApiError, now: Partial<SecretRequest>) => {
    const deliver = () => Promise.reject(refusal);
    await show(<SecretCard request={request} />, {
      server: (api) => {
        api.secrets = { ...api.secrets, deliver, get: async () => ({ ...request, ...now }) };
      },
    });
    await type("Pages", "correct horse");
    await press("Send");
  };

  test("its card says a secret is asked, whatever the agent called it", async () => {
    await show(<SecretCard request={request} />);
    expect(words()).toContain("Asks for a secret");
    expect(pressable("Send")).not.toBeNull();
    expect(field("Pages").type).toBe("password");
  });

  test("only the person asked can type it: anyone else reads who it waits for", async () => {
    await show(<SecretCard request={{ ...request, requestedForUserId: "u-joao" }} />);
    expect(words()).toContain("Only João can answer.");
    expect(on().queryByLabelText("Pages")).toBeNull();
    expect(controls()).toEqual([]);
  });

  test("once the request ends, what was typed is gone from the card, not only out of sight", async () => {
    const Live = () => {
      const [status, setStatus] = useState<SecretRequest["status"]>("pending");
      return (
        <>
          <SecretCard request={{ ...request, status }} />
          <Button label="End" onPress={() => setStatus("expired")} />
          <Button label="Ask again" onPress={() => setStatus("pending")} />
        </>
      );
    };
    await show(<Live />);
    await type("Pages", "correct horse");
    await press("End");
    expect(on().queryByLabelText("Pages")).toBeNull();
    await press("Ask again");
    expect(field("Pages").value).toBe("");
  });

  test("sent after the request ended, the card says how it ended and the field goes with what was typed", async () => {
    await sent(new ApiError(409, "conflict", "Answered"), { status: "declined" });
    // Sealing it takes a moment of its own.
    await until(() => expect(words()).toContain("Declined. Ada goes on without it."));
    expect(on().queryByLabelText("Pages")).toBeNull();
  });

  test("sent while the computer is away, the card says so and keeps what was typed", async () => {
    await sent(new ApiError(409, "machine.offline", "Offline"), {});
    await until(() => expect(words()).toContain("Ada's computer isn't answering right now."));
    expect(field("Pages").value).toBe("correct horse");
  });
});

describe("a return an agent set", () => {
  test("its × asks before it drops it", async () => {
    const state = seedState();
    state.followUps = [
      {
        messageId: "f1",
        agentId: ADA_ID,
        channelId: ENG_ID,
        channelKind: "channel",
        channelName: "eng",
        threadId: null,
        at: new Date(Date.now() + 3_600_000).toISOString(),
        about: "check the deploy",
        runId: "r1",
        replyMessageId: null,
        held: false,
        canCancel: true,
      },
    ];
    const sheet = <ReturnsSheet channelId={ENG_ID} threadId={null} onPick={() => {}} />;
    await show(<SheetHostProvider>{sheet}</SheetHostProvider>, { state });
    await press(/^Cancel/);
    expect(asked(state, "chat.cancelFollowUp")).toEqual([]);
    await press(/^Cancel/);
    expect(asked(state, "chat.cancelFollowUp")).toHaveLength(1);
  });
});
