// The usage an Antigravity CLI conversation records: each step of the model holds the tokens of the request that made it, the
// cached ones apart from the input and its thoughts in the output. A step taken back later was paid for all the same, so
// every line counts. Lines may come in any order (the newest window first, then earlier pages): O(1) per line, and nothing
// kept per line. Antigravity records no price, so the cost comes from a table. Pure: it runs nothing.
import { isName, isWhole, recordOfLine } from "@herdr-ade/agent-kit";
import type { ContextUse, FollowLine, LimitWindow, TokenTally } from "@herdr-ade/agent-port";
import { costOf, windowOf, type PricedTokens } from "./pricing.ts";

/** What a conversation's file says of its usage so far; each part is null until a line tells it. */
export type AntigravityUsage = {
  model: string | null;
  context: ContextUse | null;
  tokens: TokenTally | null;
  costUsd: number | null;
  windows: LimitWindow[];
};

/** What the lines that tell something hold; the others, some as long as a file's text, are not parsed. */
const TELLS = '"input_tokens":';

const NONE: PricedTokens = { input: 0, output: 0, cacheRead: 0 };

const sum = (one: PricedTokens, other: PricedTokens): PricedTokens => ({
  input: one.input + other.input,
  output: one.output + other.output,
  cacheRead: one.cacheRead + other.cacheRead,
});

/** The step last written that names its model, and how much of the context it filled. */
type Last = { at: number; model: string; used: number };

/** The usage the lines given so far record. */
export class AntigravityUsageTally {
  private total: PricedTokens | undefined;
  /** What the steps that name their model cost; undefined once one of them has no known price. */
  private cost: number | undefined = 0;
  /** The tokens of the times the conversation was made shorter. Their steps name no model; the conversation's own was asked. */
  private shortening = NONE;
  /** Where the last of those times is written. */
  private shortenedAt = -1;
  private last: Last | undefined;

  /**
   * Takes lines of the conversation's file, each once, in any order.
   *
   * @param {readonly FollowLine[]} lines - Lines the reader helper delivered, with their place in the file.
   */
  add(lines: readonly FollowLine[]): void {
    for (const { text, start } of lines) {
      if (!text.includes(TELLS)) continue;
      const { input_tokens: input, output_tokens: output, ...step } = recordOfLine(text, JSON.parse) ?? {};
      if (!isWhole(input) || !isWhole(output)) continue;
      const cacheRead = isWhole(step.cache_read_tokens) ? step.cache_read_tokens : 0;
      this.take({ input, output, cacheRead }, step.model, start);
    }
  }

  private take(tokens: PricedTokens, model: unknown, at: number): void {
    this.total = sum(this.total ?? NONE, tokens);
    if (!isName(model)) {
      this.shortening = sum(this.shortening, tokens);
      this.shortenedAt = Math.max(this.shortenedAt, at);
      return;
    }
    const cost = costOf(model, tokens);
    this.cost = this.cost === undefined || cost === undefined ? undefined : this.cost + cost;
    if (this.last !== undefined && at < this.last.at) return;
    this.last = { at, model, used: tokens.input + tokens.cacheRead + tokens.output };
  }

  /** @returns {boolean} False: each step tells its own tokens, so every line before those given counts too. */
  isWhole(): boolean {
    return false;
  }

  /** Forgets every line, as for a file that was replaced. */
  clear(): void {
    this.total = undefined;
    this.cost = 0;
    this.shortening = NONE;
    this.shortenedAt = -1;
    this.last = undefined;
  }

  /** @returns {AntigravityUsage} What the lines given so far tell. */
  usage(): AntigravityUsage {
    const { total, last } = this;
    const tokens = total === undefined ? null : { ...total, cacheWrite: 0 };
    if (last === undefined) return { model: null, context: null, tokens, costUsd: null, windows: [] };
    return { model: last.model, context: this.contextOf(last), tokens, costUsd: this.costBy(last.model), windows: [] };
  }

  /** How much of the context is filled; not known from the time it was made shorter to the next step. */
  private contextOf({ model, used, at }: Last): ContextUse | null {
    const size = windowOf(model);
    return size === undefined || this.shortenedAt > at ? null : { used, size };
  }

  private costBy(model: string): number | null {
    const shortening = costOf(model, this.shortening);
    return this.cost === undefined || shortening === undefined ? null : this.cost + shortening;
  }
}
