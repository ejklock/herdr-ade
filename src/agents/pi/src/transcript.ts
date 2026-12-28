// Pi's adapter of the conversation port: turns the session lines the follower delivers into the turns a chat view
// draws. This is the one file that knows Pi's line shapes. It only maps the lines it is given: it runs no command and
// reads no file.
//
// Each line is one JSON entry with an `id` and a `parentId`; the entries form a tree, and the conversation shown is the
// branch that ends at the latest entry written (Pi appends each new entry under the entry it is at, so the last line is
// where the person is). A message entry holds a `user`, `assistant` or `toolResult` message: an assistant message holds
// every text, reasoning and tool call block of the model's answer (none at all when the request failed or was stopped
// before the first word), and each tool result is an entry of its own. The session header has an `id` too, the session's
// UUID, and no parent, so it is a root of its own that the chain never reaches. It and the entries that carry no message
// (model and thinking changes, labels, names, extension data) add nothing to the conversation.
//
// PiG, oh-my-pi and Prime keep this format, and oh-my-pi adds to it. An entry of a call to the model beside the
// conversation hangs off an earlier entry and names where the person is in `activeLeafId`, null when the conversation is
// empty; `/clear` writes a `reset_boundary`, and the conversation shown starts after it; and a message under the person's
// name that the agent wrote says so.
import {
  AnsweredCalls,
  TurnDrafts,
  callItems,
  compactionNotice,
  contentOf,
  elidedOf,
  imageReferenceOf,
  interruptedNotice,
  isFields,
  isName,
  nameOrNull,
  personItems,
  recordOfLine,
  textItem,
  timeOf,
  type Fields,
  type ItemPlace,
  type ParseLine,
} from "@herdr-ade/agent-kit";
import type {
  ConversationSource,
  FollowLine,
  ImageReference,
  NoticeItem,
  ToolCallItem,
  ToolResult,
  Turn,
  TurnItem,
} from "@herdr-ade/agent-port";
import { recordedOf, toolViewOf, type Recorded } from "./tool-views.ts";

/** What the adapter can be given in place of its defaults. */
export type ConversationOptions = {
  /** Reads one line's text as JSON, throwing when it is not; defaults to `JSON.parse`. */
  parse?: ParseLine;
};

/** The result of a tool call, as the line that carries it holds it, with what was recorded beside it. */
type ResultOf = { callId: string; result: ToolResult; recorded: Recorded };

/** What one line adds to the conversation, kept so the line is never read again. */
type Node = {
  id: string;
  /** The entry this one continues, `parentId`; null for the first entry. */
  parent: string | null;
  /** The entry the branch shown ends at once this one is written: itself, or the one it names; null for an empty branch. */
  tip: string | null;
  /** Whether the conversation shown starts after this entry. */
  isBoundary: boolean;
  /** The byte offset the line starts at in the file: the order lines were written in. */
  start: number;
  at: number | null;
  isAssistant: boolean;
  stopReason: string | null;
  items: readonly TurnItem[];
  results: readonly ResultOf[];
};

/** What Pi writes as the stop reason of an assistant message that wants its tool calls answered before it goes on. */
const TOOL_USE = "toolUse";
/** What Pi writes as the stop reason of an assistant message the person stopped. */
const ABORTED = "aborted";
/** Base64 text is four characters for every three bytes. */
const BASE64_RATIO = 3 / 4;

/**
 * The reference to an image block's data. Pi writes an image as `{type, data, mimeType}` with the data in base64; the
 * helper replaces that block by its image reference, whatever the data's size, and a helper of an older version left
 * the data out only when it was over 64 KiB. Either way only an image whose data was left out can be fetched later.
 *
 * @param {unknown} block - One content block of a message or a result.
 * @returns {ImageReference | undefined} The line, byte range, media type and size of the data (the decoded size; from
 *   an older helper's elided data, up to two bytes less than the padding says); undefined for any other block, an
 *   image whose data lies in the line, and one with no media type.
 */
function imageOf(block: unknown): ImageReference | undefined {
  const reference = imageReferenceOf(block);
  if (reference !== undefined) return reference;
  if (!isFields(block) || block.type !== "image" || !isName(block.mimeType)) return undefined;
  const data = elidedOf(block.data);
  if (data === undefined) return undefined;
  return {
    kind: "image",
    line: data.line,
    start: data.start,
    end: data.end,
    mediaType: block.mimeType,
    bytes: Math.floor(data.bytes * BASE64_RATIO),
  };
}

const messageOf = (line: Fields): Fields => (isFields(line.message) ? line.message : {});

const NO_ANSWER = { result: null, recorded: {} };

/** The items of one block of an assistant message; reasoning and blocks of an unknown type have none. */
function agentItem(id: string, block: unknown): TurnItem[] {
  if (!isFields(block)) return [];
  if (block.type === "text") return textItem(id, block);
  if (block.type !== "toolCall") return [];
  return callItems(id, { callId: block.id, name: block.name, input: block.arguments }, (call) =>
    toolViewOf(call, NO_ANSWER),
  );
}

/** The items of an assistant message, one per block that shows, in block order. */
const agentItems = (entryId: string, content: unknown): TurnItem[] =>
  (Array.isArray(content) ? content : []).flatMap((block, index) => agentItem(`${entryId}:${index}`, block));

/**
 * The notice an assistant message leaves when the person stopped it: Pi writes such a message with the stop reason
 * `aborted`, and with no content at all when it was stopped before the first word. Its text is the first line of Pi's
 * reason that holds text: a provider can append its raw reply after that line, which is not for the person to read.
 */
function interruption(id: string, message: Fields): NoticeItem[] {
  if (message.stopReason !== ABORTED) return [];
  const said =
    typeof message.errorMessage === "string"
      ? (message.errorMessage
          .split(/\r?\n/)
          .map((line) => line.trim())
          .find((line) => line !== "") ?? "")
      : "";
  return [interruptedNotice(`${id}:interrupted`, said === "" ? undefined : said)];
}

/** The result of the tool call a `toolResult` message answers; none for a message that names no call. */
function resultsOf(message: Fields): ResultOf[] {
  if (!isName(message.toolCallId)) return [];
  const { body, images } = contentOf(message.content, imageOf);
  return [
    {
      callId: message.toolCallId,
      result: { body, isError: message.isError === true, images },
      recorded: recordedOf(message.details),
    },
  ];
}

type Added = { items: readonly TurnItem[]; results: readonly ResultOf[] };
const NOTHING: Added = { items: [], results: [] };

/** Whether a message under the person's name is one oh-my-pi wrote itself, to have the model go on. */
const isOfAgent = (message: Fields): boolean => message.attribution === "agent" || message.synthetic === true;

/** What a message entry adds; a shell command the person ran, and any other role, add nothing. */
function addedByMessage(message: Fields, id: string): Added {
  switch (message.role) {
    case "user":
      if (isOfAgent(message)) return NOTHING;
      return { items: personItems(id, contentOf(message.content, imageOf)), results: [] };
    case "assistant":
      return { items: [...agentItems(id, message.content), ...interruption(id, message)], results: [] };
    case "toolResult":
      return { items: [], results: resultsOf(message) };
    default:
      return NOTHING;
  }
}

/** What an entry adds to the conversation. */
function addedBy(line: Fields, id: string): Added {
  switch (line.type) {
    case "message":
      return addedByMessage(messageOf(line), id);
    case "compaction":
      return { items: [compactionNotice(id)], results: [] };
    default:
      return NOTHING;
  }
}

/** Reads a line into what it adds to the conversation; undefined for a line with no id, which cannot join the chain. */
function readNode(line: Fields, start: number): Node | undefined {
  const { id } = line;
  if (!isName(id)) return undefined;
  const message = messageOf(line);
  const isAssistant = line.type === "message" && message.role === "assistant";
  return {
    id,
    parent: nameOrNull(line.parentId),
    tip: line.activeLeafId === undefined ? id : nameOrNull(line.activeLeafId),
    isBoundary: line.type === "reset_boundary",
    start,
    at: timeOf(line.timestamp),
    isAssistant,
    stopReason: isAssistant ? nameOrNull(message.stopReason) : null,
    ...addedBy(line, id),
  };
}

/** Whether an entry is where the person is once it is written, as every one but those beside the conversation. */
const isOwnTip = (node: Node): boolean => node.tip === node.id;

/** Whether an entry written after the tip of the branch is the next one of the conversation shown. */
const continues = (node: Node, tip: Node): boolean => isOwnTip(node) && node.parent === tip.id && !node.isBoundary;

/** A call with its result, and its view read from the result and what was recorded beside it. */
function readAnswer(call: ToolCallItem, { result, recorded }: ResultOf): ToolCallItem {
  return { ...call, result, view: toolViewOf(call, { result, recorded }) };
}

/** Whether an entry ends the turn it is in: an assistant message does unless it asked for tool calls, which reopens it. */
const endsTurn = (node: Node): boolean | undefined =>
  node.isAssistant ? node.stopReason !== null && node.stopReason !== TOOL_USE : undefined;

const hasPendingCall = (items: readonly TurnItem[]): boolean =>
  items.some((item) => item.kind === "tool-call" && item.result === null);

/** The turns of the entries of a branch, added in the order they were written. */
class DrawnTurns {
  private readonly calls: AnsweredCalls<ResultOf>;
  private readonly drafts = new TurnDrafts(({ ended, items }) => ended && !hasPendingCall(items));
  /** The calls that have no result yet, by id, each with where it lies. */
  private readonly waiting = new Map<string, { call: ToolCallItem; place: ItemPlace }>();

  /**
   * @param {readonly Node[]} branch - The entries, in the order they were written.
   * @param {AnsweredCalls<ResultOf>} calls - The calls read so far, shared by every drawing of the conversation.
   */
  constructor(branch: readonly Node[], calls: AnsweredCalls<ResultOf>) {
    this.calls = calls;
    for (const node of branch) this.add(node);
  }

  /** The turns: the same array while no entry changed them, and the same object for a turn that did not change. */
  turns(): readonly Turn[] {
    return this.drafts.turns();
  }

  /** Adds the entry that continues the last one. */
  add(node: Node): void {
    for (const item of node.items) {
      const place = this.drafts.add(item, node.at);
      if (item.kind === "tool-call") this.waiting.set(item.callId, { call: item, place });
    }
    for (const answer of node.results) this.settle(answer);
    if (node.items.length > 0 || node.results.length > 0 || node.isAssistant)
      this.drafts.touch(node.at, endsTurn(node));
  }

  /** Gives the newest call still waiting under the result's id its result; a result that answers no call held is left out. */
  private settle(answer: ResultOf): void {
    const held = this.waiting.get(answer.callId);
    if (held === undefined) return;
    this.waiting.delete(answer.callId);
    this.drafts.replace(held.place, this.calls.of(held.call, answer));
  }
}

/**
 * Pi's conversation: holds what each session line adds and draws the chain that ends at the latest entry.
 *
 * Each line is read once, when it first arrives; a line held already (by its place in the file, or by its `id`) is
 * skipped without being read. Drawing never reads the text, and reads a call's output once. An entry that continues the
 * branch joins what is drawn at a cost that does not grow with the entries held.
 */
export class PiConversation implements ConversationSource {
  private readonly parse: ParseLine;
  private nodes = new Map<string, Node>();
  private seen = new Set<number>();
  /** The ids some held entry names as its parent, so an entry that arrives after its child still changes the drawing. */
  private named = new Set<string>();
  private latest: Node | undefined;
  /** The latest entry that is a tip itself, where the branch ends while the one the latest entry names is not held. */
  private latestOwnTip: Node | undefined;
  /** The turns of the branch drawn; undefined while the branch is to be walked again. */
  private drawn: DrawnTurns | undefined;
  private readonly calls = new AnsweredCalls(readAnswer);
  /** Pi runs a line the person starts with an exclamation mark as a shell command (two marks keep its output from the model). */
  readonly shellPrefix = "!";

  /**
   * @param {ConversationOptions} [options] - The JSON reader to use in place of `JSON.parse`.
   */
  constructor(options: ConversationOptions = {}) {
    this.parse = options.parse ?? ((text) => JSON.parse(text));
  }

  reset(lines: readonly FollowLine[]): void {
    this.nodes = new Map();
    this.seen = new Set();
    this.named = new Set();
    this.latest = undefined;
    this.latestOwnTip = undefined;
    this.drawn = undefined;
    this.take(lines);
  }

  append(lines: readonly FollowLine[]): void {
    this.take(lines, false);
  }

  prepend(lines: readonly FollowLine[]): void {
    this.take(lines, true);
  }

  turns(): readonly Turn[] {
    this.drawn ??= new DrawnTurns(this.chain(), this.calls);
    return this.drawn.turns();
  }

  /** Pi has no permission modes to report. */
  permissionLabel(): string | undefined {
    return undefined;
  }

  /**
   * Reads the lines not held yet. An entry that continues the branch joins the turns drawn, and one beside it that
   * leaves its tip where it is changes nothing; any other one has the branch walked again at the next draw, as an entry
   * of another branch, one a held entry names as its parent and a page that goes in front change which entries it passes.
   */
  private take(lines: readonly FollowLine[], inFront = true): void {
    for (const line of lines) {
      if (this.seen.has(line.start)) continue;
      this.seen.add(line.start);
      const node = this.read(line);
      if (node !== undefined && !this.nodes.has(node.id)) this.join(node, inFront);
    }
  }

  /** Holds an entry, and draws it, leaves the drawing as it is or has the branch walked again. */
  private join(node: Node, inFront: boolean): void {
    const tip = this.tip();
    const isLast = !inFront && node.start > (this.latest?.start ?? -1) && !this.named.has(node.id);
    this.hold(node);
    if (isLast && tip !== undefined) {
      if (this.tip() === tip) return;
      if (continues(node, tip)) return this.drawn?.add(node);
    }
    this.drawn = undefined;
  }

  /** The entry the branch shown ends at; undefined for an empty conversation. */
  private tip(): Node | undefined {
    const named = this.latest?.tip;
    return named === null || named === undefined ? undefined : (this.nodes.get(named) ?? this.latestOwnTip);
  }

  private read(line: FollowLine): Node | undefined {
    const record = recordOfLine(line.text, this.parse);
    return record === undefined ? undefined : readNode(record, line.start);
  }

  private hold(node: Node): void {
    this.nodes.set(node.id, node);
    if (node.parent !== null) this.named.add(node.parent);
    if (this.latest === undefined || node.start > this.latest.start) this.latest = node;
    if (isOwnTip(node) && (this.latestOwnTip === undefined || node.start > this.latestOwnTip.start))
      this.latestOwnTip = node;
  }

  /**
   * The entries of the branch shown, in the order they were written: from its tip back to the first entry, to one whose
   * parent is not held or to the last time the conversation was cleared.
   */
  private chain(): Node[] {
    const branch: Node[] = [];
    const walked = new Set<string>();
    for (
      let current = this.tip();
      current !== undefined && !current.isBoundary && !walked.has(current.id);
      current = current.parent === null ? undefined : this.nodes.get(current.parent)
    ) {
      walked.add(current.id);
      branch.push(current);
    }
    return branch.reverse();
  }
}
