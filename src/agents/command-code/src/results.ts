// What the text a tool answered with says of how the call went. Command Code marks no failure: the text the model was given is
// all its session file holds of a result. Texts are those of 1.100.3.
import { firstTextOf, linesOf, nameOf, type AgentEnd } from "@herdr-ade/agent-kit";
import type { ToolResult } from "@herdr-ade/agent-port";

const REFUSED = "Permission denied by the user.";
const SKIPPED = "Skipped — the run was interrupted.";
const ABORTED = "Command aborted";
const TIMED_OUT = /^Command timed out after \d+ms/;
/** How the text of a sub-agent that did not finish starts. */
const AGENT_CUT_SHORT = /^\[sub-agent /;
const AGENT_INTERRUPTED = "[sub-agent interrupted";
/** How the texts of failures of any tool start. */
const FAILED =
  /^(?:Error: |Permission denied by the user|Skipped — |Blocked|No tool named "|File not found|Path does not )/;
/** How the texts of a change to a file that was made start; the tools have many for one that was not. */
const CHANGED = /^(?:Edited |Created |File created |The file )/;
const CHANGES = new Set(["edit_file", "write_file"]);
const EXIT_CODE = /^Exit code: (-?\d+)/;
/** What a sub-agent took, after its words. */
const TOOK = /\n*<usage>total_tokens: \d+\ntool_uses: (\d+)\nturns: \d+\nduration_ms: (\d+)<\/usage>\s*$/;
const AGENT_ID = /^agent_id: (\S+)$/m;
const AGENT_STATUS = /^status: (\S+)$/m;

/** The text of a result, or what is there of one the helper left the rest out of. */
export const toldBy = (result: ToolResult | null): string => firstTextOf(result);

/** Whether the person did not allow the call. */
export const isRefused = (text: string): boolean => text === REFUSED;

/** The last line of a text that ends with what stopped it, as of a command stopped or out of time. */
const lastLineOf = (text: string): string => text.slice(text.lastIndexOf("\n") + 1);

/** Whether the person stopped the agent while the call ran, or before it did. */
export const isStopped = (text: string): boolean =>
  text === SKIPPED || lastLineOf(text) === ABORTED || text.startsWith(AGENT_INTERRUPTED);

/** The code a command ended with; undefined when the text tells none, as for one that went well or was stopped. */
export function exitCodeOf(text: string): number | undefined {
  const code = EXIT_CODE.exec(text)?.[1];
  return code === undefined ? undefined : Number(code);
}

/** Whether a command was ended before it was over. */
export const isCutShort = (text: string): boolean => isStopped(text) || TIMED_OUT.test(lastLineOf(text));

/**
 * @param {string} tool - The tool's name.
 * @param {string} text - What it answered.
 * @returns {boolean} Whether the call failed.
 */
export function hasFailed(tool: string, text: string): boolean {
  if (FAILED.test(text) || isStopped(text)) return true;
  if (CHANGES.has(tool)) return !CHANGED.test(text);
  if (tool === "agent") return AGENT_CUT_SHORT.test(text);
  return tool === "shell_command" && (exitCodeOf(text) !== undefined || isCutShort(text));
}

/** What a sub-agent said last, and what it took when that is told. */
export type Report = { summary: string | null; toolUses: number | null; durationMs: number | null };

export function reportOf(text: string): Report {
  const took = TOOK.exec(text);
  const said = (took === null ? text : text.slice(0, took.index)).trim();
  const [toolUses, durationMs] = took === null ? [null, null] : [Number(took[1]), Number(took[2])];
  return { summary: said === "" ? null : said, toolUses, durationMs };
}

/**
 * The sub-agent that works on after its call was answered, as the answer tells it.
 *
 * @param {string} text - What the tool `agent` answered.
 * @returns {string | undefined} Its id; undefined for one that ended with the call.
 */
export const leftAtWork = (text: string): string | undefined =>
  /^(?:Background agent launched|The user moved this agent to the background)/.test(text)
    ? AGENT_ID.exec(text)?.[1]
    : undefined;

/**
 * How a sub-agent of the background ended, as a message to the model or the tool that asks for it tells.
 *
 * @param {string} text - The lines `agent_id:` and `status:` among others, then an empty line and its report.
 * @returns {{ agentId: string, end: AgentEnd }[]} The sub-agent and its end; none for one still at work and any other text.
 */
export function agentEndIn(text: string): { agentId: string; end: AgentEnd }[] {
  const gap = text.indexOf("\n\n");
  const head = gap === -1 ? text : text.slice(0, gap);
  const [agentId, status] = [nameOf(AGENT_ID.exec(head)?.[1]), nameOf(AGENT_STATUS.exec(head)?.[1])];
  if (agentId === undefined || status === undefined || status === "running") return [];
  const summary = gap === -1 ? null : reportOf(text.slice(gap)).summary;
  return [{ agentId, end: { state: status === "completed" ? "done" : "failed", summary } }];
}

/**
 * @param {string} question - The question as it was asked.
 * @param {string} text - What was answered: a line `<question> → <answer>` for each question the person answered.
 * @returns {string | null} The answer; null when there is none.
 */
export function answerTo(question: string, text: string): string | null {
  const asked = `${question} → `;
  const at = text.startsWith(asked) ? 0 : text.indexOf(`\n${asked}`) + 1;
  if (at === 0 && !text.startsWith(asked)) return null;
  return linesOf(text.slice(at + asked.length))[0] ?? null;
}
