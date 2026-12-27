// The usage Codex records in its session file. After each call it writes a `token_count` event with the session's totals so
// far, the counts of the last call, the size of the model's window and the account's limits, so nothing is summed here: the
// event written last tells it all, and each `turn_context` names the model. Lines may come in any order (the newest window
// first, then earlier pages), so of each kind the one written last is kept: O(1) per line and in memory. Codex records no
// price, so the cost is not known. Pure: it runs nothing.
import { isFields, isName, isWhole, recordOfLine, type Fields } from "@herdr-ade/agent-kit";
import type { ContextUse, FollowLine, LimitWindow, TokenTally } from "@herdr-ade/agent-port";

/** What a Codex session file says of its usage so far; each part is null, or empty, until a line tells it. */
export type CodexUsage = {
  model: string | null;
  context: ContextUse | null;
  tokens: TokenTally | null;
  costUsd: null;
  windows: LimitWindow[];
};

type Counts = { tokens: TokenTally; context: ContextUse | null };

/** What a line told, with the place it was written at. */
type Told<T> = { value: T; at: number };

/**
 * The lines that tell something, by their start: Codex writes the time, the number and the type before the rest, so a line
 * as long as a command's whole output is passed over without being searched or parsed.
 */
const TELLS = /"type":"(?:token_count|turn_context)"/;
const START_CHARS = 200;

const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 1440;

/** The session's tokens; Codex counts the cached ones, read and written, in the input too. */
function tokensOf(counts: unknown): TokenTally | undefined {
  if (!isFields(counts)) return undefined;
  const { input_tokens: all, output_tokens: output } = counts;
  if (!isWhole(all) || !isWhole(output)) return undefined;
  const cacheRead = isWhole(counts.cached_input_tokens) ? counts.cached_input_tokens : 0;
  const cacheWrite = isWhole(counts.cache_write_input_tokens) ? counts.cache_write_input_tokens : 0;
  return { input: Math.max(0, all - cacheRead - cacheWrite), output, cacheRead, cacheWrite };
}

/** The part of the model's window the last call filled, which Codex counts as all its tokens. */
function contextOf(last: unknown, size: unknown): ContextUse | null {
  if (!isFields(last) || !isWhole(last.total_tokens) || !isWhole(size) || size === 0) return null;
  return { used: last.total_tokens, size };
}

function countsOf(info: unknown): Counts | undefined {
  if (!isFields(info)) return undefined;
  const tokens = tokensOf(info.total_token_usage);
  return tokens && { tokens, context: contextOf(info.last_token_usage, info.model_context_window) };
}

/** A window's length in the largest unit it is whole in, as in "5h" and "7d". */
function lengthWords(minutes: number): string {
  if (minutes % MINUTES_PER_DAY === 0) return `${minutes / MINUTES_PER_DAY}d`;
  return minutes % MINUTES_PER_HOUR === 0 ? `${minutes / MINUTES_PER_HOUR}h` : `${minutes}m`;
}

function windowOf(id: "primary" | "secondary", window: unknown): LimitWindow | undefined {
  if (!isFields(window)) return undefined;
  const { used_percent: usedPercent, window_minutes: length, resets_at: resets } = window;
  if (typeof usedPercent !== "number" || !(usedPercent >= 0)) return undefined;
  const minutes = isWhole(length) && length > 0 ? length : null;
  return {
    id,
    label: minutes === null ? "Limit" : lengthWords(minutes),
    usedPercent,
    resetsAt: resetOf(resets),
    minutes,
  };
}

/** The time a window resets, from its seconds since the epoch; null for none and for one no date can hold. */
function resetOf(seconds: unknown): string | null {
  const date = new Date(isWhole(seconds) ? seconds * 1000 : Number.NaN);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** The windows a line tells; undefined for one that tells none, as Codex writes for an account it has not asked about. */
function windowsOf(limits: unknown): LimitWindow[] | undefined {
  if (!isFields(limits)) return undefined;
  const windows = [windowOf("primary", limits.primary), windowOf("secondary", limits.secondary)];
  const told = windows.filter((window) => window !== undefined);
  return told.length === 0 ? undefined : told;
}

const later = <T>(known: Told<T> | undefined, value: T | undefined, at: number): Told<T> | undefined =>
  value === undefined || (known !== undefined && known.at > at) ? known : { value, at };

/** The usage the lines given so far record. */
export class CodexUsageTally {
  private model: Told<string> | undefined;
  private counts: Told<Counts> | undefined;
  private windows: Told<LimitWindow[]> | undefined;

  /**
   * Takes lines of the session file, each once, in any order.
   *
   * @param {readonly FollowLine[]} lines - Lines the reader helper delivered, with their place in the file.
   */
  add(lines: readonly FollowLine[]): void {
    for (const { text, start } of lines) {
      if (!TELLS.test(text.slice(0, START_CHARS))) continue;
      const line = recordOfLine(text, JSON.parse);
      if (line !== undefined && isFields(line.payload)) this.take(line.type, line.payload, start);
    }
  }

  private take(type: unknown, payload: Fields, at: number): void {
    if (type === "turn_context") this.model = later(this.model, isName(payload.model) ? payload.model : undefined, at);
    if (type !== "event_msg" || payload.type !== "token_count") return;
    this.counts = later(this.counts, countsOf(payload.info), at);
    this.windows = later(this.windows, windowsOf(payload.rate_limits), at);
  }

  /** @returns {boolean} Whether no line before those given can tell more than they do: the model and the counts are known. */
  isWhole(): boolean {
    return this.model !== undefined && this.counts !== undefined;
  }

  /** Forgets every line, as for a file that was replaced. */
  clear(): void {
    this.model = undefined;
    this.counts = undefined;
    this.windows = undefined;
  }

  /** @returns {CodexUsage} What the lines given so far tell. */
  usage(): CodexUsage {
    const counts = this.counts?.value;
    return {
      model: this.model?.value ?? null,
      context: counts?.context ?? null,
      tokens: counts?.tokens ?? null,
      costUsd: null,
      windows: this.windows?.value ?? [],
    };
  }
}
