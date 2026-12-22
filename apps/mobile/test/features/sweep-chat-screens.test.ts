import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { addTargets, channelMembersHrefs } from "../../src/features/chat/members";
import { newMissionHref } from "../../src/features/chat/new-mission";

const src = (file: string) => readFileSync(join(import.meta.dir, "../../src", file), "utf8");

describe("managing a channel's members is screens, not sheet steps", () => {
  test("the list, adding and one agent each have their address, by the channel's id", () => {
    expect(channelMembersHrefs.list("c1")).toBe("/channel-members?channelId=c1");
    expect(channelMembersHrefs.add("c1")).toBe("/channel-members-add?channelId=c1");
    expect(channelMembersHrefs.agent("c1", "a1")).toBe("/channel-agent?channelId=c1&agentId=a1");
    expect(addTargets(["agent:a1", "person:u1"])).toEqual([{ agentId: "a1" }, { userId: "u1" }]);
  });
});

describe("a new mission is a form on its own screen", () => {
  test("its start travels in the address", () => {
    expect(newMissionHref({ channelId: "c1" })).toBe("/mission-new?channelId=c1");
    expect(
      newMissionHref({ channelId: "c1", threadId: "t1", goal: "Ship it", agentId: "a1", currentThreadId: "t1" }),
    ).toBe("/mission-new?channelId=c1&threadId=t1&goal=Ship+it&agentId=a1&current=t1");
    expect(newMissionHref({ channelId: "c1", goal: "  " })).toBe("/mission-new?channelId=c1");
  });

  test("the bar's word asks for the plan; who does it is a grouped choice; leaving with a goal typed asks first", () => {
    const screen = src("features/chat/NewMissionScreen.tsx");
    expect(screen).toMatch(/label: t\("mobile\.newMission\.submit"\),\s*disabled: !ready,\s*onPress: submit/);
    expect(screen).toContain("checked={a.agentId === chosen}");
    expect(screen).toContain("useUnsavedGuard(");
    expect(screen).toContain("<LoadFailed onRetry={() => void eligible.refetch()} />");
    expect(screen).not.toContain("ActivityIndicator");
  });
});
