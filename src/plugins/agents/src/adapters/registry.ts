// The one place the plugin chooses an agent: the program key Herdr detects in a terminal picks the agent's adapter
// object, which holds what the plugin has of the harness. A new harness joins the list below with a file of its own in
// `harnesses/`; nothing else in the plugin names an agent, but the list of the programs the chat button shows on
// (`chat-programs.ts`), which the type checker asks an entry of here for each.
import type { Exec, HelperRunners, ReadPrompt, RequestAdapter } from "@herdr-ade/agent-port";
import {
  ANTIGRAVITY_KEY,
  CLAUDE_CODE_KEY,
  CODEX_KEY,
  COMMAND_CODE_KEY,
  COPILOT_KEY,
  CRUSH_KEY,
  GEMINI_KEY,
  GOOSE_KEY,
  GROK_KEY,
  HERMES_KEY,
  KIMI_KEY,
  OH_MY_PI_KEY,
  OPENCODE_KEY,
  PIG_KEY,
  PI_KEY,
  PRIME_KEY,
  type ChatProgramKey,
} from "./chat-programs.ts";
import type { HarnessAdapter, SessionWiring, TerminalWatcher, UsageWiring } from "./harness.ts";
import { antigravity } from "./harnesses/antigravity.ts";
import { claudeCode } from "./harnesses/claude-code.ts";
import { codex } from "./harnesses/codex.ts";
import { commandCode } from "./harnesses/command-code.ts";
import { copilot } from "./harnesses/copilot.ts";
import { crush } from "./harnesses/crush.ts";
import { gemini } from "./harnesses/gemini.ts";
import { goose } from "./harnesses/goose.ts";
import { grok } from "./harnesses/grok.ts";
import { hermes } from "./harnesses/hermes.ts";
import { kimi } from "./harnesses/kimi.ts";
import { openCode } from "./harnesses/opencode.ts";
import { ohMyPi, pi, pig, prime } from "./harnesses/pi.ts";
import type { ChoiceMemory } from "#bind/choice.ts";
import type { SessionAdapter } from "#chat-view/session.ts";
import type { Clock } from "#follow/follow.ts";
import type { StartWatch } from "#reader/read.ts";

/** The harness of every program the chat button shows on, so that a program added there without one does not type-check. */
const CHAT_HARNESSES: Record<ChatProgramKey, HarnessAdapter> = {
  [CLAUDE_CODE_KEY]: claudeCode,
  [PI_KEY]: pi,
  [OPENCODE_KEY]: openCode,
  [CODEX_KEY]: codex,
  [GEMINI_KEY]: gemini,
  [COPILOT_KEY]: copilot,
  [GROK_KEY]: grok,
  [ANTIGRAVITY_KEY]: antigravity,
  [PIG_KEY]: pig,
  [OH_MY_PI_KEY]: ohMyPi,
  [PRIME_KEY]: prime,
  [KIMI_KEY]: kimi,
  [GOOSE_KEY]: goose,
  [CRUSH_KEY]: crush,
  [HERMES_KEY]: hermes,
  [COMMAND_CODE_KEY]: commandCode,
};

/** Every harness the plugin knows, by the key of its program in Herdr's program table. */
const HARNESSES: ReadonlyMap<string, HarnessAdapter> = new Map(Object.entries(CHAT_HARNESSES));

/**
 * @param {string} programKey - The key of the program in Herdr's program table.
 * @returns {HarnessAdapter | undefined} The harness's adapter; undefined for a program the plugin knows no harness of.
 */
export function harnessFor(programKey: string): HarnessAdapter | undefined {
  return HARNESSES.get(programKey);
}

/**
 * @param {string} programKey - The key of the program in Herdr's program table.
 * @returns {ReadPrompt | undefined} The reading of the program's prompt off its screen; undefined for a program whose
 *   prompt the chat cannot read.
 */
export function promptReaderFor(programKey: string): ReadPrompt | undefined {
  return harnessFor(programKey)?.chat?.prompt;
}

/**
 * @param {string} programKey - The key of the program in Herdr's program table.
 * @returns {RequestAdapter | undefined} How the program's questions, plans and permissions are read off its screen and
 *   answered with keys; undefined for a program whose requests the chat cannot read.
 */
export function requestAdapterFor(programKey: string): RequestAdapter | undefined {
  return harnessFor(programKey)?.chat?.requests;
}

/**
 * @param {string} programKey - The key of the program in Herdr's program table.
 * @returns {readonly string[] | undefined} The keys that stop the program's turn; undefined for a program that Herdr's own
 *   stop key stops.
 */
export function stopKeysFor(programKey: string): readonly string[] | undefined {
  return harnessFor(programKey)?.chat?.stopKeys;
}

/**
 * @param {string} programKey - The key of the program in Herdr's program table.
 * @returns {boolean} Whether the keys that stop the program's turn close it when it is in none.
 */
export function stopKeysCloseFor(programKey: string): boolean {
  return harnessFor(programKey)?.chat?.stopKeysClose === true;
}

/**
 * @param {string} programKey - The key of the program in Herdr's program table.
 * @returns {readonly string[] | undefined} The keys that have the program take the next line as a shell command; none for
 *   a program that no key has take one, undefined for one that takes it with its prefix before it.
 */
export function shellKeysFor(programKey: string): readonly string[] | undefined {
  return harnessFor(programKey)?.chat?.shellKeys;
}

/**
 * @param {string} programKey - The key of the program in Herdr's program table.
 * @returns {boolean} Whether the program takes no message while it works, so that the chat keeps each until the turn ends.
 */
export function holdsMessagesFor(programKey: string): boolean {
  return harnessFor(programKey)?.chat?.holdsMessages === true;
}

/**
 * @param {string} programKey - The key of the program in Herdr's program table.
 * @returns {boolean} Whether the program writes the person's message only once its first step is over.
 */
export function writesLateFor(programKey: string): boolean {
  return harnessFor(programKey)?.chat?.writesLate === true;
}

/**
 * @param {HelperRunners} runners - The helper runners of the mod, shared by every terminal.
 * @param {Clock} clock - The time and the pause the binder and the followers use.
 * @param {Exec} exec - Herdr's `exec`, which an adapter asks its agent for its commands through.
 * @param {ChoiceMemory} [choices] - The conversations people chose, which the chat panes of one terminal share.
 * @returns {(programKey: string) => SessionAdapter | undefined} The session adapter for the program Herdr's program
 *   table names by that key; undefined for a program the chat cannot read. The binder of an adapter is one for every call.
 */
export function adapterChooser(
  runners: HelperRunners,
  clock: Clock,
  exec: Exec,
  choices: ChoiceMemory = new Map(),
): (programKey: string) => SessionAdapter | undefined {
  const wiring: SessionWiring = { runners, clock, exec, choices };
  const sessions = new Map<string, SessionAdapter>();
  for (const [key, adapter] of HARNESSES) {
    if (adapter.chat !== undefined) sessions.set(key, adapter.chat.session(wiring));
  }
  return (programKey) => sessions.get(programKey);
}

/**
 * @param {UsageWiring} wiring - The helper runners, the clock, Herdr's `hc` and `exec`, and the app home the watches are built from.
 * @returns {StartWatch} Starts the watch of a wanted terminal for the harness its program key names; starts nothing,
 *   and gives undefined, for a program with no harness or a harness with no usage part. The watches share one binder
 *   and one token count for each harness.
 */
export function usageWatcherOf(wiring: UsageWiring): StartWatch {
  const watchers = new Map<string, TerminalWatcher>();
  for (const [key, adapter] of HARNESSES) {
    if (adapter.usage !== undefined) watchers.set(key, adapter.usage.watcher(wiring));
  }
  return (target, publish, before) => watchers.get(target.program)?.(target, publish, before);
}
