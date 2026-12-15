import type { JudgeAnswer, JudgeQuestion } from "../judge";

/**
 * Who answers a person's turn in a call (`POST /api/voice/v1/who`): the router's fast judge reads the turn, what was
 * said before it and who is in the call, in any language, instead of word lists. The voice service acts on the answer
 * and keeps its own rules only for when this fails or is slow.
 *
 * The instructions and examples are the same on every turn and come first; the turn's own data is the `state`.
 */
export const WHO_INSTRUCTIONS = `A voice call between people and AI agents. \`turn\` is what \`speaker\` just said, from speech recognition: names may be misspelled, commas missing. \`recent\` came before it, oldest first. Which agent should answer \`turn\`?
- An agent, when the turn calls it by name anywhere (with or without a comma, after "ok" or "tá", at the end), or, naming nobody, carries on the talk the speaker was just having with it (\`last_spoke_to\`, \`last_spoke_s_ago\`). Of several agents named, the one it asks or tells something. Asking one agent to ask another speaks to the first.
- \`everyone\`: it speaks to all the agents and each should answer for itself (a greeting to all, a question to each).
- \`nobody\`: it calls a person (one of \`people\`), people talk among themselves, it only talks about an agent (what it sent, its photo), or nothing calls for an answer.
Examples (agents Lia and Max, people Ana and Rui):
"Tá, Lia, abre o painel pra mim?" → Lia
"Max onde ficou o relatório" → Max
"Can you all see my screen? Max, can you?" → Max
"Lia, ask Max whether the build passed" → Lia
"Good morning everyone!" / "Bom dia, pessoal!" → everyone
"Rui, você viu o e-mail?" → nobody
"a Lia me mandou isso ontem" / "I'm looking at Max's notes" → nobody
"ok, let's move on" → nobody
Max just asked Ana something; Ana: "sim, pode mandar" → Max`;

/** The judgment's kind on its usage rows (`usage_records.requested_model`) and in fakes. */
export const WHO_KIND = "call_who";

/** How long the judge may take: the voice service stops waiting a little after (800 ms) and uses its rules. */
export const WHO_TIMEOUT_MS = 700;

/**
 * Another agent named with about as much weight as the pick ("Lia and Max, did you see it?") answers after it.
 * ponytail: a fixed bar on the pick's probabilities; a question per agent if two-agent turns turn out common.
 */
export const WHO_SECOND_AGENT_P = 0.3;

const EVERYONE = "everyone";
const NOBODY = "nobody";

export interface WhoInput {
  /** The person who spoke, by name. */
  speaker: string;
  turn: string;
  /** What was said before, oldest first. */
  recent: { from: string; text: string }[];
  /** The agents in the call, in the order they joined. */
  agents: { agentId: string; name: string; role: string; lastSpokeS: number | null; lastSpokeTo: string | null }[];
  /** The people in the call, by name. */
  people: string[];
}

/** The judge's state and question for a turn, and which agent each of the question's options stands for. */
export function whoQuestion(input: WhoInput) {
  const keys = new Map<string, string>();
  const criteria: Record<string, string> = {};
  for (const a of input.agents) {
    let key = a.name.trim() || "agent";
    for (let n = 2; key in criteria || key === EVERYONE || key === NOBODY; n++) key = `${a.name.trim()} (${n})`;
    keys.set(key, a.agentId);
    criteria[key] = a.role ? `${a.name}, ${a.role}` : a.name;
  }
  criteria[EVERYONE] = "Every agent, each answering for itself.";
  criteria[NOBODY] = "No agent answers.";
  const state = {
    speaker: input.speaker,
    turn: input.turn,
    recent: input.recent.map((r) => `${r.from}: ${r.text}`),
    agents: input.agents.map((a) => ({
      name: a.name,
      role: a.role || null,
      last_spoke_s_ago: a.lastSpokeS,
      last_spoke_to: a.lastSpokeTo,
    })),
    people: input.people,
  };
  const question: JudgeQuestion = { type: "choice", instructions: WHO_INSTRUCTIONS, criteria };
  return { state, questions: { to: question }, keys };
}

/** The agents that answer, in order (empty: nobody), and a short reason for logs. */
export function whoAnswer(answer: JudgeAnswer | undefined, keys: Map<string, string>, agentIds: string[]) {
  const pick = answer?.choice;
  const p = answer?.probabilities ?? {};
  if (pick === EVERYONE) return { answer: agentIds, reason: `everyone ${round(p[EVERYONE])}` };
  const first = pick ? keys.get(pick) : undefined;
  if (!pick || !first) return { answer: [], reason: `nobody ${round(p[NOBODY])}` };
  const also = [...keys]
    .filter(([key, id]) => id !== first && (p[key] ?? 0) >= WHO_SECOND_AGENT_P)
    .sort(([a], [b]) => (p[b] ?? 0) - (p[a] ?? 0))
    .map(([, id]) => id);
  return { answer: [first, ...also], reason: `agent ${round(p[pick])}${also.length ? ` +${also.length}` : ""}` };
}

const round = (n: number | undefined) => (n ?? 0).toFixed(2);
