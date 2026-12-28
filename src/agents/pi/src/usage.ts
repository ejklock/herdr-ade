// The usage Pi, and the agents that keep its format, record in their session file, summed on the Herdr side: every
// line of a call to the model carries its tokens and the cost the agent priced it at, in dollars, so nothing is priced
// here. Lines may come in any order (the newest window first, then earlier pages), so the sums never depend on order and
// the model is the one of the line written last. Pure: it runs nothing.
import { isFields, isName, nameOf, recordOfLine, type Fields } from "@herdr-ade/agent-kit";
import type { FollowLine, TokenTally } from "@herdr-ade/agent-port";

/** What Pi's session file says of its usage so far; each part is null until a line tells it. */
export type PiUsage = { model: string | null; tokens: TokenTally | null; costUsd: number | null };

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

/** What a call to the model took: its tokens, and its dollars when the agent priced it. */
type Spent = { tokens: TokenTally; costUsd: number | undefined };

/** What one line tells of the usage; a field is absent when it tells nothing of it. */
type LineUsage = {
  model?: string | undefined;
  spent?: Spent | undefined;
  /** The entry `spent` belongs to: the line's own, or the reply whose sum the line writes again. */
  entry?: string | undefined;
  /** Whether `spent` stands in place of what the entry told before. */
  writesAgain?: boolean;
};

/** The tokens of a reply's usage, when all four counts are whole and not negative numbers. */
const tokensOf = (usage: Fields): TokenTally | undefined => {
  const { input, output, cacheRead, cacheWrite } = usage;
  return isCount(input) && isCount(output) && isCount(cacheRead) && isCount(cacheWrite)
    ? { input, output, cacheRead, cacheWrite }
    : undefined;
};

/** The cost Pi recorded for a reply, in dollars. */
const costOf = (usage: Fields): number | undefined => {
  const cost = usage.cost;
  return isFields(cost) && isCount(cost.total) ? cost.total : undefined;
};

/** What a recorded usage says was spent; undefined when its counts are not all there. */
const spentIn = (usage: unknown): Spent | undefined => {
  const tokens = isFields(usage) ? tokensOf(usage) : undefined;
  return tokens === undefined || !isFields(usage) ? undefined : { tokens, costUsd: costOf(usage) };
};

/** The usage a tool's result holds: its own, or that of the sub-agent oh-my-pi's `task` ran, in its details. */
const usageOfResult = ({ usage, toolName, details }: Fields): unknown =>
  usage ?? (toolName === "task" && isFields(details) ? details.usage : undefined);

/** What a message tells: a reply its model and what it took, a tool's result what the tool spent on a model. */
function usageOfMessage({ message, id }: Fields): LineUsage {
  if (!isFields(message)) return {};
  if (message.role === "toolResult") return { spent: spentIn(usageOfResult(message)) };
  if (message.role !== "assistant") return {};
  return { model: nameOf(message.model), spent: spentIn(message.usage), entry: nameOf(id) };
}

/** The model a change names: Pi's `modelId`, or oh-my-pi's `model`, which starts with its provider. */
const changedModel = ({ modelId, model }: Fields): string | undefined =>
  nameOf(modelId) ?? nameOf(model)?.replace(/^[^/]*\//, "");

const ownUsage = (line: Fields): LineUsage => ({ spent: spentIn(line.usage) });

/**
 * What the lines tell by their type. Beside the replies, each of these holds the usage of a call to the model that the
 * agent counts in its own total: a compaction and the summary of a branch left, a call that kept the cache warm
 * (`usage`), one beside the conversation (`model_usage`, which Prime writes as custom data), and the sum Prime writes
 * again for a reply once the sub-agents it started have spent theirs.
 */
const USAGE_BY_TYPE: ReadonlyMap<unknown, (line: Fields) => LineUsage> = new Map([
  ["message", usageOfMessage],
  ["model_change", (line: Fields): LineUsage => ({ model: changedModel(line) })],
  ["compaction", ownUsage],
  ["branch_summary", ownUsage],
  ["usage", ownUsage],
  ["model_usage", ownUsage],
  [
    "custom",
    ({ customType, data }: Fields): LineUsage =>
      customType === "model_usage" && isFields(data) ? { spent: spentIn(data.usage) } : {},
  ],
  [
    "child_usage_attributed",
    ({ targetId, aggregateUsage }: Fields): LineUsage =>
      isName(targetId) ? { spent: spentIn(aggregateUsage), entry: targetId, writesAgain: true } : {},
  ],
]);

/** What one line of a session file tells of the usage; undefined for a line that is no record or of another type. */
function usageOfLine(text: string): LineUsage | undefined {
  const line = recordOfLine(text, JSON.parse);
  return line === undefined ? undefined : USAGE_BY_TYPE.get(line.type)?.(line);
}

/** What a reply counts for, and where the line that wrote it again is; no place while only the reply told it. */
type Counted = { spent: Spent; at: number | undefined };

/** The sums of the usage of the lines given so far, and the model of the latest line that names one. */
export class PiUsageTally {
  private tokens: TokenTally | undefined;
  private costUsd: number | undefined;
  private model: { name: string; at: number } | undefined;
  /** What each reply counts for, by its entry, for the line that writes its sum again. */
  private replies = new Map<string, Counted>();

  /**
   * Adds lines of the session file, each once, in any order.
   *
   * @param {readonly FollowLine[]} lines - Lines the reader helper delivered, with their place in the file.
   */
  add(lines: readonly FollowLine[]): void {
    for (const line of lines) {
      const told = usageOfLine(line.text);
      if (told === undefined) continue;
      if (told.model !== undefined && (this.model === undefined || line.start > this.model.at))
        this.model = { name: told.model, at: line.start };
      if (told.spent !== undefined)
        this.count(told.spent, told.entry, told.writesAgain === true ? line.start : undefined);
    }
  }

  /** Forgets every line, as for a file that was replaced. */
  clear(): void {
    this.tokens = undefined;
    this.costUsd = undefined;
    this.model = undefined;
    this.replies = new Map();
  }

  /** @returns {PiUsage} What the lines given so far tell. */
  usage(): PiUsage {
    return { model: this.model?.name ?? null, tokens: this.tokens ?? null, costUsd: this.costUsd ?? null };
  }

  /**
   * Counts what a line says was spent. Of the lines that tell a reply's, the last one that wrote it again counts, and
   * takes back what the others added; `at` is where such a line is.
   */
  private count(spent: Spent, entry: string | undefined, at: number | undefined): void {
    const counted = entry === undefined ? undefined : this.replies.get(entry);
    if (counted?.at !== undefined && (at === undefined || at < counted.at)) return;
    if (entry !== undefined) this.replies.set(entry, { spent, at });
    if (at !== undefined && counted !== undefined) this.sum(counted.spent, -1);
    this.sum(spent, 1);
  }

  private sum({ tokens, costUsd }: Spent, times: 1 | -1): void {
    this.tokens = added(this.tokens ?? NO_TOKENS, tokens, times);
    if (costUsd !== undefined) this.costUsd = (this.costUsd ?? 0) + times * costUsd;
  }
}

const NO_TOKENS: TokenTally = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

const added = (first: TokenTally, second: TokenTally, times: 1 | -1): TokenTally => ({
  input: first.input + times * second.input,
  output: first.output + times * second.output,
  cacheRead: first.cacheRead + times * second.cacheRead,
  cacheWrite: first.cacheWrite + times * second.cacheWrite,
});
