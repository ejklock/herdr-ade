// The usage Copilot CLI records in its session file: a `session.usage_record` for each request to a model, its sub-agents' too,
// with the tokens it took and the most the model's prompt may hold. Every request counts once, and the context is what the
// last one of the conversation itself filled. Lines may come in any order (the newest window first, then earlier pages):
// O(1) per line and in memory. Copilot counts its cost in requests and credits, not in money. Pure: it runs nothing.
//
// Its input holds the cached tokens and its output the reasoning: measured with 1.0.129 on a server that answered 1000 tokens
// of prompt, 600 of them cached, and 50 of answer, 30 of them reasoning.
import { isFields, isName, isWhole, recordOfLine, type Fields } from "@herdr-ade/agent-kit";
import type { ContextUse, FollowLine, LimitWindow, TokenTally } from "@herdr-ade/agent-port";

/** What a session file says of its usage so far; each part is null until a line tells it. */
export type CopilotUsage = {
  model: string | null;
  context: ContextUse | null;
  tokens: TokenTally | null;
  costUsd: null;
  windows: LimitWindow[];
};

/** How a line that tells usage begins; the others, some as long as a file's text, are not parsed. */
const TELLS = '{"type":"session.usage_record"';

const wholeOr0 = (count: unknown): number => (isWhole(count) ? count : 0);

function tokensOf({ inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens }: Fields): TokenTally | undefined {
  if (!isWhole(inputTokens) || !isWhole(outputTokens)) return undefined;
  const [cacheRead, cacheWrite] = [wholeOr0(cacheReadTokens), wholeOr0(cacheWriteTokens)];
  return { input: Math.max(0, inputTokens - cacheRead - cacheWrite), output: outputTokens, cacheRead, cacheWrite };
}

type Last = { at: number; model: string | null; context: ContextUse | null };

/** The usage the lines given so far record. */
export class CopilotUsageTally {
  private total: TokenTally | undefined;
  private last: Last | undefined;

  /**
   * Takes lines of the session file, each once, in any order.
   *
   * @param {readonly FollowLine[]} lines - Lines the reader helper delivered, with their place in the file.
   */
  add(lines: readonly FollowLine[]): void {
    for (const { text, start } of lines) {
      if (!text.startsWith(TELLS)) continue;
      const event = recordOfLine(text, JSON.parse);
      if (!isFields(event?.data) || !isFields(event.data.usage)) continue;
      this.count(event.data.usage);
      if (!isName(event.agentId)) this.keepLast(event.data.usage, start);
    }
  }

  private count(usage: Fields): void {
    const tokens = tokensOf(usage);
    if (tokens === undefined) return;
    const sum = this.total ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    this.total = {
      input: sum.input + tokens.input,
      output: sum.output + tokens.output,
      cacheRead: sum.cacheRead + tokens.cacheRead,
      cacheWrite: sum.cacheWrite + tokens.cacheWrite,
    };
  }

  private keepLast({ model, inputTokens, outputTokens, maxPromptTokens: size }: Fields, at: number): void {
    if (this.last !== undefined && this.last.at > at) return;
    const used = wholeOr0(inputTokens) + wholeOr0(outputTokens);
    this.last = { at, model: isName(model) ? model : null, context: isWhole(size) && size > 0 ? { used, size } : null };
  }

  /** @returns {boolean} False: each request tells its own tokens, so every line before those given counts too. */
  isWhole(): boolean {
    return false;
  }

  /** Forgets every line, as for a file that was replaced. */
  clear(): void {
    this.total = undefined;
    this.last = undefined;
  }

  /** @returns {CopilotUsage} What the lines given so far tell. */
  usage(): CopilotUsage {
    const { model = null, context = null } = this.last ?? {};
    return { model, context, tokens: this.total ?? null, costUsd: null, windows: [] };
  }
}
