// The usage Hermes keeps of a session: its tokens and what they cost so far, and the model it is asked with. Each message
// carries the figures of the moment it was read. The size of the model's context is not in the session, and what a sub-agent
// spent is in a session of its own, so neither is told. Pure: it runs nothing.
import { isFields, isWhole, nameOrNull, recordOfLine, type Fields } from "@herdr-ade/agent-kit";
import type { ContextUse, FollowLine, LimitWindow, TokenTally } from "@herdr-ade/agent-port";

/** What a session says of its usage so far; each part is null until a message tells it. */
export type HermesUsage = {
  model: string | null;
  context: ContextUse | null;
  tokens: TokenTally | null;
  costUsd: number | null;
  windows: LimitWindow[];
};

const NOTHING: HermesUsage = { model: null, context: null, tokens: null, costUsd: null, windows: [] };

const wholeOr0 = (count: unknown): number => (isWhole(count) ? count : 0);

function usageOf(session: Fields): HermesUsage {
  const [input, output] = [wholeOr0(session.input), wholeOr0(session.output)];
  const [cacheRead, cacheWrite] = [wholeOr0(session.cacheRead), wholeOr0(session.cacheWrite)];
  const isSpent = input + output + cacheRead + cacheWrite > 0;
  const { cost } = session;
  return {
    ...NOTHING,
    model: nameOrNull(session.model),
    tokens: isSpent ? { input, output, cacheRead, cacheWrite } : null,
    // Hermes counts nothing for a model whose price it does not know, so nothing is not told as a cost.
    costUsd: typeof cost === "number" && cost > 0 ? cost : null,
  };
}

/** The usage the messages given last tell. */
export class HermesUsageTally {
  private told = NOTHING;

  /**
   * Takes messages of the session, in any order.
   *
   * @param {readonly FollowLine[]} lines - Lines the reader helper delivered, all with the session's figures of that moment.
   */
  add(lines: readonly FollowLine[]): void {
    const newest = lines.at(-1);
    const held = newest === undefined ? undefined : recordOfLine(newest.text, JSON.parse);
    if (isFields(held?.session)) this.told = usageOf(held.session);
  }

  /** @returns {boolean} Whether no message before those given can tell more than they do: any one tells all. */
  isWhole(): boolean {
    return this.told !== NOTHING;
  }

  /** Forgets every message, as for a conversation that was cleared. */
  clear(): void {
    this.told = NOTHING;
  }

  /** @returns {HermesUsage} What the messages given last tell. */
  usage(): HermesUsage {
    return this.told;
  }
}
