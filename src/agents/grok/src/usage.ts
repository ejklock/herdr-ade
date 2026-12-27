// The usage Grok records in its session file: at the end of each turn, a stopped one's too, the tokens and the cost of all its
// requests, and on most lines how much of the context the conversation fills. Lines may come in any order (the newest window
// first, then earlier pages). Only the lines that end a turn, tell a message of the person or a window are parsed; of any other
// a few hundred bytes at each end are looked at, so a line costs the same whatever its length. Pure: it runs nothing.
//
// Its input holds the cached tokens and its output the reasoning: measured with 1.0.116 on a server that answered 1000 tokens
// of prompt, 600 of them cached, and 50 of answer, 30 of them reasoning. The file tells the size of the context only when Grok
// made the conversation shorter by itself, so the size is told from outside.
import { isFields, isName, isWhole, recordOfLine, type Fields } from "@herdr-ade/agent-kit";
import type { ContextUse, FollowLine, LimitWindow, TokenTally } from "@herdr-ade/agent-port";
import { updateOf } from "./records.ts";

/** What a session file says of its usage so far; each part is null until a line tells it. */
export type GrokUsage = {
  model: string | null;
  context: ContextUse | null;
  tokens: TokenTally | null;
  costUsd: number | null;
  windows: LimitWindow[];
};

/** "1 USD = 10^10 ticks", in the user guide Grok installs. */
const TICKS_PER_USD = 1e10;
/** How far into a line its kind is told, and how far from its end the context's tokens are. */
const [HEAD, TAIL] = [320, 640];
const KIND = /"sessionUpdate":"(?:turn_completed|user_message_chunk|auto_compact_started)"/;
/** In a text a line quotes, each of these quotes would have a backslash before it. */
const FILLED = /"_meta":\{"totalTokens":(\d+)/;

const wholeOr0 = (count: unknown): number => (isWhole(count) ? count : 0);

/** What the line written last says of something, whatever order the lines are read in. */
class Latest<Value> {
  private at = -1;
  private value: Value | undefined;

  tell(at: number, value: Value | undefined): void {
    if (value === undefined || at < this.at) return;
    this.at = at;
    this.value = value;
  }

  get(): Value | undefined {
    return this.value;
  }
}

class Told {
  readonly model = new Latest<string>();
  readonly filled = new Latest<number>();
  readonly window = new Latest<number>();
  tokens: TokenTally | undefined;
  ticks = 0;
  /** Whether a turn did not tell all its cost: a sum without it would pass for the whole bill. */
  costIsPartial = false;

  add(usage: Fields): void {
    if (!isWhole(usage.inputTokens) || !isWhole(usage.outputTokens)) return;
    const [cacheRead, cacheWrite] = [wholeOr0(usage.cachedReadTokens), wholeOr0(usage.cacheCreationTokens)];
    const sum = this.tokens ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    this.tokens = {
      input: sum.input + Math.max(0, usage.inputTokens - cacheRead - cacheWrite),
      output: sum.output + usage.outputTokens,
      cacheRead: sum.cacheRead + cacheRead,
      cacheWrite: sum.cacheWrite + cacheWrite,
    };
    this.ticks += wholeOr0(usage.costUsdTicks);
    this.costIsPartial ||=
      !isWhole(usage.costUsdTicks) || usage.costIsPartial === true || usage.usageIsIncomplete === true;
  }
}

/** The usage the lines given so far record. */
export class GrokUsageTally {
  private readonly windowSize: () => number | undefined;
  private told = new Told();

  /** @param {() => number | undefined} [windowSize] - The tokens the model's context holds, as Grok tells it beside the file. */
  constructor(windowSize: () => number | undefined = () => undefined) {
    this.windowSize = windowSize;
  }

  /**
   * Takes lines of the session file, each once, in any order.
   *
   * @param {readonly FollowLine[]} lines - Lines the reader helper delivered, with their place in the file.
   */
  add(lines: readonly FollowLine[]): void {
    for (const { text, start } of lines) {
      const filled = FILLED.exec(text.slice(-TAIL))?.[1];
      if (filled !== undefined) this.told.filled.tell(start, Number(filled));
      if (KIND.test(text.slice(0, HEAD))) this.take(updateOf(recordOfLine(text, JSON.parse)), start);
    }
  }

  private take(update: Fields | undefined, at: number): void {
    if (update === undefined) return;
    if (isFields(update.usage)) this.told.add(update.usage);
    if (isFields(update._meta) && isName(update._meta.modelId)) this.told.model.tell(at, update._meta.modelId);
    if (isWhole(update.context_window)) this.told.window.tell(at, update.context_window);
  }

  /** @returns {boolean} False: each turn tells its own tokens, so every line before those given counts too. */
  isWhole(): boolean {
    return false;
  }

  /** Forgets every line, as for a file that was replaced. */
  clear(): void {
    this.told = new Told();
  }

  /** @returns {GrokUsage} What the lines given so far tell. */
  usage(): GrokUsage {
    const { model, filled, window, tokens, ticks, costIsPartial } = this.told;
    const [used, size] = [filled.get(), this.windowSize() ?? window.get()];
    return {
      model: model.get() ?? null,
      context: used === undefined || size === undefined || size <= 0 ? null : { used, size },
      tokens: tokens ?? null,
      costUsd: tokens === undefined || costIsPartial ? null : ticks / TICKS_PER_USD,
      windows: [],
    };
  }
}
