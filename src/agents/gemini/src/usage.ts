// The usage Gemini CLI records in its conversation file: each message of the model holds the tokens of the request that made
// it, and is written again, with the same tokens, as its calls go on. So each message counts once, whatever is taken back
// later, and the context is what the last one filled. Lines may come in any order (the newest window first, then earlier
// pages): O(1) per line, and one short entry in memory per message. Gemini records no price and no limit of the account.
// Pure: it runs nothing.
import { isFields, isName, isWhole, recordOfLine, type Fields } from "@herdr-ade/agent-kit";
import type { ContextUse, FollowLine, LimitWindow, TokenTally } from "@herdr-ade/agent-port";

/** What a conversation file says of its usage so far; each part is null until a line tells it. */
export type GeminiUsage = {
  model: string | null;
  context: ContextUse | null;
  tokens: TokenTally | null;
  costUsd: null;
  windows: LimitWindow[];
};

/** What the lines that tell something hold; the others, some as long as a file's text, are not parsed. */
const TELLS = '"tokens":{';

/** The size of a model's window, as Gemini has it (`core/src/core/tokenLimits.ts`): its own models all have the same. */
const WINDOW = 1_048_576;
const GEMMA_WINDOW = 256_000;

/** The tokens of one request; Gemini counts the cached ones in the input, and the thoughts apart from the output. */
function tokensOf(counts: Fields): TokenTally | undefined {
  const { input, output, cached, thoughts, tool } = counts;
  if (!isWhole(input) || !isWhole(output)) return undefined;
  const [cacheRead, thought, byTools] = [cached, thoughts, tool].map((count) => (isWhole(count) ? count : 0));
  return {
    input: Math.max(0, input - (cacheRead ?? 0)) + (byTools ?? 0),
    output: output + (thought ?? 0),
    cacheRead: cacheRead ?? 0,
    cacheWrite: 0,
  };
}

type Last = { at: number; model: string | null; context: ContextUse | null };

/** The usage the lines given so far record. */
export class GeminiUsageTally {
  private readonly counted = new Set<string>();
  private total: TokenTally | undefined;
  private last: Last | undefined;

  /**
   * Takes lines of the conversation file, each once, in any order.
   *
   * @param {readonly FollowLine[]} lines - Lines the reader helper delivered, with their place in the file.
   */
  add(lines: readonly FollowLine[]): void {
    for (const { text, start } of lines) {
      if (!text.includes(TELLS)) continue;
      const message = recordOfLine(text, JSON.parse);
      if (message !== undefined && isName(message.id) && isFields(message.tokens))
        this.take(message.id, message.model, message.tokens, start);
    }
  }

  private take(id: string, model: unknown, counts: Fields, at: number): void {
    const tokens = tokensOf(counts);
    if (tokens === undefined) return;
    if (this.last === undefined || at > this.last.at) {
      const name = isName(model) ? model : null;
      const size = name?.startsWith("gemma-") === true ? GEMMA_WINDOW : WINDOW;
      this.last = { at, model: name, context: isWhole(counts.total) ? { used: counts.total, size } : null };
    }
    if (this.counted.has(id)) return;
    this.counted.add(id);
    const sum = this.total ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    this.total = {
      input: sum.input + tokens.input,
      output: sum.output + tokens.output,
      cacheRead: sum.cacheRead + tokens.cacheRead,
      cacheWrite: 0,
    };
  }

  /** @returns {boolean} False: each message tells its own tokens, so every line before those given counts too. */
  isWhole(): boolean {
    return false;
  }

  /** Forgets every line, as for a file that was replaced. */
  clear(): void {
    this.counted.clear();
    this.total = undefined;
    this.last = undefined;
  }

  /** @returns {GeminiUsage} What the lines given so far tell. */
  usage(): GeminiUsage {
    const { model = null, context = null } = this.last ?? {};
    return { model, context, tokens: this.total ?? null, costUsd: null, windows: [] };
  }
}
