import { HANDLE_END } from "@agenteschat/tokens/handle-end";
import type { Message } from "../api/types";
import { type MdRangedBlock, parseMarkdown, plainInline, plainLines } from "./markdown";

/**
 * A long message from one agent to another in a conversation, or the report of work another agent handed it (ADR 0034):
 * the apps show how it starts and "Ver mais", which opens the whole message in place. Other messages to people stay
 * whole, and so does everything inside a thread view.
 */

/** About how many characters fit on one line of a message: the web's column and the phone's. */
export const TALK_LINE_CHARS = { web: 96, phone: 40 } as const;

/** Below this many lines (as drawn) a message stays whole. */
const FOLD_MIN_LINES = 12;
/** What the fold hides must be worth a click. */
const FOLD_MIN_MORE = 4;
/** A first paragraph longer than this is cut at a word, with "…". */
const LEAD_MAX_CHARS = 360;
/** One with fewer lines than this goes on into what follows it. */
const LEAD_LINES = 3;
/** What a cut never goes through: code, a wiki link, a link, an address. */
const WHOLE = /(`[^`]+`|\[\[[^[\]\n]+\]\]|!?\[[^[\]]+\]\([^()\s]+\)|https?:\/\/\S+)/;

const OPENING_MENTION = new RegExp(`^\\s*@([a-zA-Z0-9][a-zA-Z0-9_-]{1,31})${HANDLE_END}`);

/**
 * An agent's message to another agent: it answers another agent's message (`meta.toAgent`, set by the server on
 * every message of a run that agent's message started; `meta.joined` before it), it reports the work that agent handed
 * it (`meta.handedReport`), or it opens by mentioning another agent ("@Iris, …"). `agentOf` reads a handle as an
 * agent's id.
 */
export function talksToAgent(
  m: Pick<Message, "author" | "body" | "meta">,
  agentOf: (handle: string) => string | undefined,
): boolean {
  if (m.author.type !== "agent") return false;
  const self = m.author.id;
  const to = m.meta?.toAgent;
  if (typeof to === "string" && to !== self) return true;
  if (m.meta?.joined === true || m.meta?.handedReport !== undefined) return true;
  const handle = m.body.match(OPENING_MENTION)?.[1];
  const id = handle ? agentOf(handle.toLowerCase()) : undefined;
  return Boolean(id && id !== self);
}

export interface TalkFold {
  /** How it starts (`leadOf`), as Markdown (its mentions and marks kept); plain text when no paragraph opens it. */
  lead: string;
  /** About how many more lines the whole message has. */
  more: number;
}

/** About how many lines `text` takes at `perLine` characters a line, a link counting as its words. */
const linesOf = (text: string, perLine: number) =>
  text.split("\n").reduce((n, line) => n + Math.max(1, Math.ceil(plainInline(line).trim().length / perLine)), 0);

/** Cut at the last word that fits in `max` characters as read, with "…". A mark the cut leaves open is closed. */
function cut(text: string, max: number): string {
  if (plainInline(text).length <= max) return text;
  let kept = "";
  let room = max;
  for (const [i, part] of text.split(WHOLE).entries()) {
    const size = plainInline(part).length;
    if (size > room) {
      const head = Array.from(part).slice(0, room).join("");
      const at = head.lastIndexOf(" ");
      if (i % 2 === 0) kept += at > room * 0.6 ? head.slice(0, at) : head;
      // A link goes whole or not at all, and whole when nothing before it can be read ("- [The report](…)").
      else if (!/\p{L}/u.test(kept)) kept += part;
      break;
    }
    kept += part;
    room -= size;
  }
  kept = kept.trimEnd();
  if (kept === text.trimEnd()) return text;
  const open = ["**", "~~"].filter((mark) => kept.split(mark).length % 2 === 0);
  return `${kept}${open.join("")}…`;
}

/**
 * How a message starts, as written: its first paragraph, and what follows a short one, prose or a list, up to about
 * `LEAD_LINES` lines. "11 of the 12 went out." alone would hide the one that didn't. A heading over them all is left
 * out, and a line that only opens what the fold hides ("What is left:") stays with it. A message that opens with
 * anything else (code, a table): its first line of prose, plain.
 */
function leadOf(blocks: MdRangedBlock[], source: string, perLine: number): string {
  const written = source.split(/\r\n?|\n/);
  let lead = "";
  let opening = "";
  let left = LEAD_LINES;
  for (const block of blocks.slice(blocks.findIndex((b) => b.type !== "heading"))) {
    if (block.type !== "paragraph" && block.type !== "list") break;
    if (block.type === "paragraph" && !lead) {
      lead = cut(block.text.trim(), LEAD_MAX_CHARS);
      left -= linesOf(lead, perLine);
      continue;
    }
    let joint = lead || opening ? "\n\n" : "";
    for (const line of written.slice(...block.range).filter((l) => l.trim())) {
      if (left < 1) return lead;
      opening += joint + cut(line, left * perLine);
      left -= linesOf(line, perLine);
      joint = "\n";
      if (/:[*_]*\s*$/.test(line)) continue;
      lead += opening;
      opening = "";
    }
  }
  return lead || cut(plainLines(source)[0] ?? "", LEAD_MAX_CHARS);
}

/**
 * A long text folded to how it starts, or null when it is short enough to read whole. `perLine` is how many characters
 * a line holds where it is drawn (`TALK_LINE_CHARS`): the same message folds sooner on a phone.
 */
export function foldTalk(source: string, perLine: number): TalkFold | null {
  const blocks = parseMarkdown(source, { breaks: true, ranges: true });
  const sizes = blocks.map((b) => {
    switch (b.type) {
      case "paragraph":
      case "heading":
        return linesOf(b.text, perLine);
      case "quote":
        return linesOf(b.lines.join("\n"), perLine);
      case "list":
        return b.items.reduce((n, item) => n + linesOf(item, perLine - 2), 0);
      case "code":
        return b.text.split("\n").length + 1;
      case "table":
        return b.rows.length + 2;
      case "embed":
        return 8;
      default:
        return 1;
    }
  });
  const total = sizes.reduce((a, b) => a + b, 0);
  if (total < FOLD_MIN_LINES) return null;
  const lead = leadOf(blocks, source, perLine);
  if (!lead) return null;
  const more = total - linesOf(lead.replace(/\n{2,}/g, "\n"), perLine);
  return more < FOLD_MIN_MORE ? null : { lead, more };
}
