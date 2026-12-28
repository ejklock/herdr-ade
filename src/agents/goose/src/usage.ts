// The usage goose records with each message of the model's: its tokens, what they cost where goose knows the model's price, and
// the model. Messages may come in any order (the newest window first, then earlier pages). The size of the model's context is
// written nowhere, and what a compaction and a sub-agent spent is not in these messages. Pure: it runs nothing.
import { isFields, isName, isWhole, recordOfLine, type Fields } from "@herdr-ade/agent-kit";
import type { ContextUse, FollowLine, LimitWindow, TokenTally } from "@herdr-ade/agent-port";

/** What a session says of its usage so far; each part is null until a message tells it. */
export type GooseUsage = {
  model: string | null;
  context: ContextUse | null;
  tokens: TokenTally | null;
  costUsd: number | null;
  windows: LimitWindow[];
};

const wholeOr0 = (count: unknown): number => (isWhole(count) ? count : 0);

/** The usage the messages given so far record. */
export class GooseUsageTally {
  private tokens: TokenTally | undefined;
  private costUsd: number | undefined;
  /** The model asked last, whatever order the messages are read in. */
  private last: { seq: number; model: string } | undefined;

  /**
   * Takes messages of the session, each once, in any order.
   *
   * @param {readonly FollowLine[]} lines - Lines the reader helper delivered, with the number of each message.
   */
  add(lines: readonly FollowLine[]): void {
    for (const { text, start } of lines) {
      const record = text.includes('"usage":') ? recordOfLine(text, JSON.parse) : undefined;
      if (isFields(record?.metadata)) this.take(record.metadata, start);
    }
  }

  private take({ usage, inference }: Fields, seq: number): void {
    if (!isFields(usage) || !isWhole(usage.inputTokens)) return;
    const [cacheRead, cacheWrite] = [wholeOr0(usage.cacheReadTokens), wholeOr0(usage.cacheWriteTokens)];
    const sum = this.tokens ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    this.tokens = {
      // goose counts what the cache served, and what was written to it, as input too.
      input: sum.input + Math.max(0, usage.inputTokens - cacheRead - cacheWrite),
      output: sum.output + wholeOr0(usage.outputTokens),
      cacheRead: sum.cacheRead + cacheRead,
      cacheWrite: sum.cacheWrite + cacheWrite,
    };
    const { cost } = usage;
    if (typeof cost === "number" && cost >= 0) this.costUsd = (this.costUsd ?? 0) + cost;
    const model = isFields(inference) ? inference.requestedModel : undefined;
    if (isName(model) && seq >= (this.last?.seq ?? 0)) this.last = { seq, model };
  }

  /** @returns {boolean} False: each message tells its own tokens, so every one before those given counts too. */
  isWhole(): boolean {
    return false;
  }

  /** Forgets every message, as for a conversation that was cleared. */
  clear(): void {
    this.tokens = undefined;
    this.costUsd = undefined;
    this.last = undefined;
  }

  /** @returns {GooseUsage} What the messages given so far tell. */
  usage(): GooseUsage {
    const { tokens = null, costUsd = null, last } = this;
    return { model: last?.model ?? null, context: null, tokens, costUsd, windows: [] };
  }
}
