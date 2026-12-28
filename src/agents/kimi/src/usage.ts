// The usage Kimi Code records in its session file: the tokens of every request, and those of a sub-agent once it completed, as
// its own requests are in a file of its own. Lines may come in any order (the newest window first, then earlier pages), and
// only those two kinds are parsed. Kimi writes neither a cost nor the size of the model's context. Pure: it runs nothing.
import { isFields, isName, isWhole, recordOfLine, type Fields } from "@herdr-ade/agent-kit";
import type { ContextUse, FollowLine, LimitWindow, TokenTally } from "@herdr-ade/agent-port";
import { kindOf } from "./records.ts";

/** What a session file says of its usage so far; each part is null until a line tells it. */
export type KimiUsage = {
  model: string | null;
  context: ContextUse | null;
  tokens: TokenTally | null;
  costUsd: number | null;
  windows: LimitWindow[];
};

const KINDS: ReadonlySet<string | undefined> = new Set(["usage.record", "subagent.completed"]);

const wholeOr0 = (count: unknown): number => (isWhole(count) ? count : 0);

/** The usage the lines given so far record. */
export class KimiUsageTally {
  private tokens: TokenTally | undefined;
  /** The model the request written last was made to, whatever order the lines are read in. */
  private last: { at: number; model: string } | undefined;

  /**
   * Takes lines of the session file, each once, in any order.
   *
   * @param {readonly FollowLine[]} lines - Lines the reader helper delivered, with their place in the file.
   */
  add(lines: readonly FollowLine[]): void {
    for (const { text, start } of lines) {
      const record = KINDS.has(kindOf(text)) ? recordOfLine(text, JSON.parse) : undefined;
      if (record !== undefined) this.take(record, start);
    }
  }

  private take({ model, usage }: Fields, at: number): void {
    if (!isFields(usage) || !isWhole(usage.inputOther) || !isWhole(usage.output)) return;
    const sum = this.tokens ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    this.tokens = {
      input: sum.input + usage.inputOther,
      output: sum.output + usage.output,
      cacheRead: sum.cacheRead + wholeOr0(usage.inputCacheRead),
      cacheWrite: sum.cacheWrite + wholeOr0(usage.inputCacheCreation),
    };
    if (isName(model) && at >= (this.last?.at ?? 0)) this.last = { at, model };
  }

  /** @returns {boolean} False: each request tells its own tokens, so every line before those given counts too. */
  isWhole(): boolean {
    return false;
  }

  /** Forgets every line, as for a file that was replaced. */
  clear(): void {
    this.tokens = undefined;
    this.last = undefined;
  }

  /** @returns {KimiUsage} What the lines given so far tell. */
  usage(): KimiUsage {
    return { model: this.last?.model ?? null, context: null, tokens: this.tokens ?? null, costUsd: null, windows: [] };
  }
}
