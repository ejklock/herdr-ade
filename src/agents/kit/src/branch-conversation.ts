// The conversation of an agent whose session file is a tree: each entry names the one it continues, and the conversation shown
// is the branch that ends at the latest entry written, as the agent appends each new entry under the one the person is at.
// How an entry is read is the agent's; how the entries make a branch, and a branch its turns, is here.
import type { ConversationSource, FollowLine, ToolCallItem, Turn, TurnItem } from "@herdr-ade/agent-port";
import { AnsweredCalls } from "./answered-calls.ts";
import { recordOfLine, type Fields, type ParseLine } from "./record-fields.ts";
import type { AgentEnd } from "./told-conversation.ts";
import { TurnDrafts, type ItemPlace } from "./turn-drafts.ts";

/** What one entry adds to the conversation, kept so its line is never read again. */
export type BranchEntry<Answer extends object> = {
  readonly id: string;
  /** The entry this one continues; null for the first entry. */
  readonly parent: string | null;
  /** The entry the branch shown ends at once this one is written: itself, or the one it names; null for an empty branch. */
  readonly tip: string | null;
  /** Whether the conversation shown starts after this entry. */
  readonly isBoundary: boolean;
  readonly at: number | null;
  /** True for an answer that ends its turn, false for one that goes on with it, undefined for an entry that says neither. */
  readonly ends: boolean | undefined;
  readonly items: readonly TurnItem[];
  /** What it tells of the calls asked before it. */
  readonly answers: readonly { readonly callId: string; readonly answer: Answer }[];
  /** How sub-agents that worked on after their call was answered ended; absent when it tells of none. */
  readonly agentEnds?: readonly { readonly agentId: string; readonly end: AgentEnd }[];
};

/** How an agent's entries are read. */
export type EntryReader<Answer extends object> = {
  /** What a line's record adds; undefined for one with no id, which cannot join the tree. */
  entryOf(record: Fields): BranchEntry<Answer> | undefined;
  /** A call with what answered it. */
  settle(call: ToolCallItem, answer: Answer): ToolCallItem;
  /** The sub-agent a call left at work, by the name its end is told with; absent for an agent that tells of none. */
  startedBy?(answer: Answer): string | undefined;
};

/** What such a conversation can be given in place of its defaults. */
export type BranchConversationOptions = {
  /** Reads one line's text as JSON, throwing when it is not; defaults to `JSON.parse`. */
  parse?: ParseLine;
};

/** An entry with the byte offset its line starts at in the file: the order the entries were written in. */
type Node<Answer extends object> = BranchEntry<Answer> & { readonly start: number };

/** Whether an entry is where the person is once it is written, as every one but those beside the conversation. */
const isOwnTip = ({ tip, id }: Node<object>): boolean => tip === id;

/** Whether an entry written after the tip of the branch is the next one of the conversation shown. */
const continues = (node: Node<object>, tip: Node<object>): boolean =>
  isOwnTip(node) && node.parent === tip.id && !node.isBoundary;

const hasPendingCall = (items: readonly TurnItem[]): boolean =>
  items.some((item) => item.kind === "tool-call" && item.result === null);

/** A call with where it lies. */
type HeldCall = { readonly call: ToolCallItem; readonly place: ItemPlace };

/** The turns of the entries of a branch, added in the order they were written. */
class DrawnTurns<Answer extends object> {
  private readonly calls: AnsweredCalls<Answer>;
  private readonly drafts = new TurnDrafts(({ ended, items }) => ended && !hasPendingCall(items));
  /** The calls that have no result yet, by id, each with where it lies. */
  private readonly waiting = new Map<string, HeldCall>();
  /** The calls whose sub-agent is still at work, by the sub-agent's id. */
  private readonly working = new Map<string, HeldCall>();
  private readonly startedBy: (answer: Answer) => string | undefined;

  /**
   * @param {readonly Node<Answer>[]} branch - The entries, in the order they were written.
   * @param {AnsweredCalls<Answer>} calls - The calls read so far, shared by every drawing of the conversation.
   * @param {EntryReader<Answer>} reader - Tells the sub-agent a call left at work.
   */
  constructor(branch: readonly Node<Answer>[], calls: AnsweredCalls<Answer>, reader: EntryReader<Answer>) {
    this.calls = calls;
    this.startedBy = (answer) => reader.startedBy?.(answer);
    for (const node of branch) this.add(node);
  }

  /** The turns: the same array while no entry changed them, and the same object for a turn that did not change. */
  turns(): readonly Turn[] {
    return this.drafts.turns();
  }

  /** Adds the entry that continues the last one. */
  add({ items, answers, agentEnds = [], at, ends }: Node<Answer>): void {
    for (const item of items) {
      const place = this.drafts.add(item, at);
      if (item.kind === "tool-call") this.waiting.set(item.callId, { call: item, place });
    }
    for (const { callId, answer } of answers) this.settle(callId, answer);
    for (const { agentId, end } of agentEnds) this.endAgent(agentId, end);
    if (items.length > 0 || answers.length > 0 || ends !== undefined) this.drafts.touch(at, ends);
  }

  /** Gives the newest call still waiting under an id what answered it; an answer to no call held is left out. */
  private settle(callId: string, answer: Answer): void {
    const held = this.waiting.get(callId);
    if (held === undefined) return;
    this.waiting.delete(callId);
    const call = this.calls.of(held.call, answer);
    this.drafts.replace(held.place, call);
    const agentId = this.startedBy(answer);
    if (agentId !== undefined) this.working.set(agentId, { call, place: held.place });
  }

  /** Has the call that left a sub-agent at work tell how it ended; the end of one not held is left out. */
  private endAgent(agentId: string, end: AgentEnd): void {
    const held = this.working.get(agentId);
    if (held?.call.view.kind !== "agent") return;
    this.working.delete(agentId);
    this.drafts.replace(held.place, { ...held.call, view: { ...held.call.view, ...end } });
  }
}

/**
 * Holds what each entry adds and draws the branch that ends at the latest one.
 *
 * Each line is read once, when it first arrives; a line held already (by its place in the file, or by its `id`) is
 * skipped without being read. Drawing never reads the text, and reads a call's output once. An entry that continues the
 * branch joins what is drawn at a cost that does not grow with the entries held.
 */
export class BranchConversation<Answer extends object> implements ConversationSource {
  private readonly reader: EntryReader<Answer>;
  private readonly parse: ParseLine;
  private readonly calls: AnsweredCalls<Answer>;
  private nodes = new Map<string, Node<Answer>>();
  private seen = new Set<number>();
  /** The ids some held entry names as its parent, so an entry that arrives after its child still changes the drawing. */
  private named = new Set<string>();
  private latest: Node<Answer> | undefined;
  /** The latest entry that is a tip itself, where the branch ends while the one the latest entry names is not held. */
  private latestOwnTip: Node<Answer> | undefined;
  /** The turns of the branch drawn; undefined while the branch is to be walked again. */
  private drawn: DrawnTurns<Answer> | undefined;

  readonly shellPrefix = "!";

  /**
   * @param {EntryReader<Answer>} reader - Reads the agent's entries.
   * @param {BranchConversationOptions} [options] - The JSON reader to use in place of `JSON.parse`.
   */
  constructor(reader: EntryReader<Answer>, options: BranchConversationOptions = {}) {
    this.reader = reader;
    this.parse = options.parse ?? ((text) => JSON.parse(text));
    this.calls = new AnsweredCalls((call, answer) => reader.settle(call, answer));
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
    this.drawn ??= new DrawnTurns(this.chain(), this.calls, this.reader);
    return this.drawn.turns();
  }

  /** No entry says which mode the agent asks the person in. */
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
  private join(node: Node<Answer>, inFront: boolean): void {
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
  private tip(): Node<Answer> | undefined {
    const named = this.latest?.tip;
    return named === null || named === undefined ? undefined : (this.nodes.get(named) ?? this.latestOwnTip);
  }

  private read({ text, start }: FollowLine): Node<Answer> | undefined {
    const record = recordOfLine(text, this.parse);
    const entry = record === undefined ? undefined : this.reader.entryOf(record);
    return entry === undefined ? undefined : { ...entry, start };
  }

  private hold(node: Node<Answer>): void {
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
  private chain(): Node<Answer>[] {
    const branch: Node<Answer>[] = [];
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
