// The usage Command Code records in its session file: the tokens of each request to the model, beside the answer it brought,
// with what it cost when Command Code knows the model's price. Lines may come in any order (the newest window first, then
// earlier pages), and only those that hold a usage are parsed. The size of the model's context is in no line, and what a
// sub-agent spent is told only as a sum of tokens of every kind, which is not counted. Pure: it runs nothing.
import { isFields, isName, isWhole, recordOfLine, type Fields } from "@herdr-ade/agent-kit";
import type { ContextUse, FollowLine, LimitWindow, TokenTally } from "@herdr-ade/agent-port";

/** What a session file says of its usage so far; each part is null until a line tells it. */
export type CommandCodeUsage = {
  model: string | null;
  context: ContextUse | null;
  tokens: TokenTally | null;
  costUsd: number | null;
  windows: LimitWindow[];
};

const HOLDS_USAGE = '"usage":{';

const wholeOr0 = (count: unknown): number => (isWhole(count) ? count : 0);

/** A model's name without that of its maker or provider: `fake-model` of `fake/fake-model`. */
const modelOf = (name: string): string => name.slice(name.lastIndexOf("/") + 1);

/** The usage the lines given so far record. */
export class CommandCodeUsageTally {
  private tokens: TokenTally | undefined;
  /** What the requests cost together; null once one did not tell its cost, for the sum would be too low. */
  private costUsd: number | null = 0;
  /** The model the request written last was made to, whatever order the lines are read in. */
  private last: { at: number; model: string } | undefined;

  /**
   * Takes lines of the session file, each once, in any order.
   *
   * @param {readonly FollowLine[]} lines - Lines the reader helper delivered, with their place in the file.
   */
  add(lines: readonly FollowLine[]): void {
    for (const { text, start } of lines) {
      const record = text.includes(HOLDS_USAGE) ? recordOfLine(text, JSON.parse) : undefined;
      if (record !== undefined) this.take(record, start);
    }
  }

  private take({ model, usage }: Fields, at: number): void {
    if (!isFields(usage) || !isWhole(usage.inputTokens) || !isWhole(usage.outputTokens)) return;
    const [cacheRead, cacheWrite] = [wholeOr0(usage.cacheReadTokens), wholeOr0(usage.cacheWriteTokens)];
    const sum = this.tokens ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    this.tokens = {
      // Command Code counts the cached tokens in the input too.
      input: sum.input + Math.max(0, usage.inputTokens - cacheRead - cacheWrite),
      output: sum.output + usage.outputTokens,
      cacheRead: sum.cacheRead + cacheRead,
      cacheWrite: sum.cacheWrite + cacheWrite,
    };
    const { costUsd } = usage;
    this.costUsd = this.costUsd === null || typeof costUsd !== "number" ? null : this.costUsd + costUsd;
    if (isName(model) && at >= (this.last?.at ?? 0)) this.last = { at, model: modelOf(model) };
  }

  /** @returns {boolean} False: each request tells its own tokens, so every line before those given counts too. */
  isWhole(): boolean {
    return false;
  }

  /** Forgets every line, as for a file that was replaced. */
  clear(): void {
    this.tokens = undefined;
    this.costUsd = 0;
    this.last = undefined;
  }

  /** @returns {CommandCodeUsage} What the lines given so far tell. */
  usage(): CommandCodeUsage {
    return {
      model: this.last?.model ?? null,
      context: null,
      tokens: this.tokens ?? null,
      costUsd: this.tokens === undefined ? null : this.costUsd,
      windows: [],
    };
  }
}
