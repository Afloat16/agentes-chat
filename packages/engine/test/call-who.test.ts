import { expect, test } from "bun:test";
import { WHO_INSTRUCTIONS, type WhoInput, whoAnswer, whoQuestion } from "../src/calls/who";

/** Who answers a person's turn in a call: the judge's question and how its pick becomes the agents that answer. */

const agents: WhoInput["agents"] = [
  { agentId: "id-ada", name: "Ada", role: "Ops", lastSpokeS: 4, lastSpokeTo: "Walter Demo" },
  { agentId: "id-bruno", name: "Bruno", role: "", lastSpokeS: null, lastSpokeTo: null },
];
const [ada, bruno] = agents as [WhoInput["agents"][0], WhoInput["agents"][0]];
const ids = agents.map((a) => a.agentId);
const input = {
  speaker: "Walter Demo",
  turn: "Ada onde você anotou?",
  recent: [{ from: "Ada", text: "Anotei os números." }],
  agents,
  people: ["Walter Demo", "Maya Demo"],
};

test("one choice over the agents, everyone and nobody; the turn and the call in the state", () => {
  const { state, questions, keys } = whoQuestion(input);
  expect(questions.to.type).toBe("choice");
  expect(Object.keys((questions.to as { criteria: Record<string, string> }).criteria)).toEqual([
    "Ada",
    "Bruno",
    "everyone",
    "nobody",
  ]);
  expect(keys.get("Bruno")).toBe("id-bruno");
  expect(state).toMatchObject({
    speaker: "Walter Demo",
    turn: "Ada onde você anotou?",
    recent: ["Ada: Anotei os números."],
    agents: [{ name: "Ada", role: "Ops", last_spoke_s_ago: 4, last_spoke_to: "Walter Demo" }, { name: "Bruno" }],
  });
});

test("two agents with one name, or named like an option, keep one option each", () => {
  const { keys } = whoQuestion({
    ...input,
    agents: [
      { ...ada, name: "Ada" },
      { ...bruno, name: "Ada" },
      { ...bruno, agentId: "id-x", name: "nobody" },
    ],
  });
  expect([...keys.keys()]).toEqual(["Ada", "Ada (2)", "nobody (2)"]);
});

test("the pick becomes the agents that answer, in order", () => {
  const { keys } = whoQuestion(input);
  expect(whoAnswer({ choice: "Ada", probabilities: { Ada: 0.9 } }, keys, ids).answer).toEqual(["id-ada"]);
  expect(whoAnswer({ choice: "nobody" }, keys, ids).answer).toEqual([]);
  expect(whoAnswer(undefined, keys, ids).answer).toEqual([]);
  expect(whoAnswer({ choice: "everyone" }, keys, ids).answer).toEqual(ids);
  // Two agents asked together: the second one, nearly as likely, answers after the pick.
  expect(whoAnswer({ choice: "Bruno", probabilities: { Bruno: 0.5, Ada: 0.45 } }, keys, ids).answer).toEqual([
    "id-bruno",
    "id-ada",
  ]);
  expect(whoAnswer({ choice: "Bruno", probabilities: { Bruno: 0.8, Ada: 0.1 } }, keys, ids).answer).toEqual([
    "id-bruno",
  ]);
});

test("the instructions carry examples in Portuguese and English for each kind of answer, and stay small", () => {
  for (const s of ["→ Lia", "→ Max", "→ everyone", "→ nobody", "Bom dia", "Good morning", "ask Max"])
    expect(WHO_INSTRUCTIONS).toContain(s);
  // About 4 characters a token: the instructions stay well under half the ~700-token request.
  expect(WHO_INSTRUCTIONS.length).toBeLessThan(2000);
});
