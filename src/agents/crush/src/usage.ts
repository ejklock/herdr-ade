// The usage Crush keeps of a session: what it cost so far, its sub-agents' part included, and the model of each message. The
// tokens it keeps are those of the last request alone, and the size of the model's context is in its catalog of models, not
// in the session, so neither is told. Pure: it runs nothing.
import { isFields, isName, recordOfLine, type Fields } from "@herdr-ade/agent-kit";
import type { ContextUse, FollowLine, LimitWindow, TokenTally } from "@herdr-ade/agent-port";

/** What a session says of its usage so far; each part is null until a message tells it. */
export type CrushUsage = {
  model: string | null;
  context: ContextUse | null;
  tokens: TokenTally | null;
  costUsd: number | null;
  windows: LimitWindow[];
};

/** The usage the messages given so far tell. */
export class CrushUsageTally {
  private costUsd: number | undefined;
  /** The model asked last, whatever order the messages are read in. */
  private last: { seq: number; model: string } | undefined;

  /**
   * Takes messages of the session, in any order, again when they grew.
   *
   * @param {readonly FollowLine[]} lines - Lines the reader helper delivered, with the number of each message.
   */
  add(lines: readonly FollowLine[]): void {
    // Every line of a delivery holds the session's figures of that moment.
    const newest = lines.at(-1);
    const held = newest === undefined ? undefined : recordOfLine(newest.text, JSON.parse);
    if (isFields(held?.session)) this.spent(held.session);
    for (const { text, start } of lines) {
      if (start < (this.last?.seq ?? 0) || !text.includes('"role":"assistant"')) continue;
      const model = recordOfLine(text, JSON.parse)?.model;
      if (isName(model)) this.last = { seq: start, model };
    }
  }

  /** Crush counts nothing for a model whose price it does not know, so nothing is not told as a cost. */
  private spent({ cost }: Fields): void {
    if (typeof cost === "number" && cost > 0) this.costUsd = cost;
  }

  /** @returns {boolean} Whether no message before those given can tell more than they do: the model is known. */
  isWhole(): boolean {
    return this.last !== undefined;
  }

  /** Forgets every message, as for a conversation that was cleared. */
  clear(): void {
    this.costUsd = undefined;
    this.last = undefined;
  }

  /** @returns {CrushUsage} What the messages given so far tell. */
  usage(): CrushUsage {
    const { costUsd = null, last } = this;
    return { model: last?.model ?? null, context: null, tokens: null, costUsd, windows: [] };
  }
}
