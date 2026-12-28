// The programs the chat has an adapter for, by their key in Herdr's program table. The registry (`registry.ts`) picks
// its adapter by this key, and the chat toggle offers the chat button in a pane's header only on a terminal whose
// program is one of them. The list stands apart from the registry because the toggle's mod reads only the list: the
// registry holds each harness's whole adapter, which the toggle's bundle must not carry. A new agent joins the list
// below, and the type checker then asks for its chat support in the registry.
/** The key of Claude Code in Herdr's program table. */
export const CLAUDE_CODE_KEY = "claude";

/** The key of Pi in Herdr's program table. */
export const PI_KEY = "pi";

/** The key of OpenCode in Herdr's program table. */
export const OPENCODE_KEY = "opencode";

/** The key of Codex in Herdr's program table. */
export const CODEX_KEY = "codex";

/** The key of Gemini CLI in Herdr's program table. */
export const GEMINI_KEY = "gemini";

/** The key of GitHub Copilot CLI in Herdr's program table. */
export const COPILOT_KEY = "copilot";

/** The key of Grok in Herdr's program table. */
export const GROK_KEY = "grok";

/** The key of Antigravity CLI in Herdr's program table. */
export const ANTIGRAVITY_KEY = "antigravity";

/** The key of PiG in Herdr's program table. */
export const PIG_KEY = "pig";

/** The key of oh-my-pi in Herdr's program table. */
export const OH_MY_PI_KEY = "omp";

/** The key of Prime Agent in Herdr's program table. */
export const PRIME_KEY = "prime-agent";

/** The key of Kimi Code in Herdr's program table. */
export const KIMI_KEY = "kimi";

/** The key of goose in Herdr's program table. */
export const GOOSE_KEY = "goose";

/** The key of Crush in Herdr's program table. */
export const CRUSH_KEY = "crush";

/** The key of Hermes in Herdr's program table. */
export const HERMES_KEY = "hermes";

/** The key of Command Code in Herdr's program table. */
export const COMMAND_CODE_KEY = "command-code";

/**
 * Every program the chat offers its button on; the registry keys its chat support by this list's type.
 */
export const CHAT_PROGRAM_KEYS = [
  CLAUDE_CODE_KEY,
  PI_KEY,
  OPENCODE_KEY,
  CODEX_KEY,
  GEMINI_KEY,
  COPILOT_KEY,
  GROK_KEY,
  ANTIGRAVITY_KEY,
  PIG_KEY,
  OH_MY_PI_KEY,
  PRIME_KEY,
  KIMI_KEY,
  GOOSE_KEY,
  CRUSH_KEY,
  HERMES_KEY,
  COMMAND_CODE_KEY,
] as const;

/** The key of a program the chat has an adapter for. */
export type ChatProgramKey = (typeof CHAT_PROGRAM_KEYS)[number];

/**
 * @param {string} programKey - The key of the program in Herdr's program table.
 * @returns {boolean} True when the chat has an adapter for the program, which narrows the key to `ChatProgramKey`.
 */
export function hasChatAdapter(programKey: string): programKey is ChatProgramKey {
  return (CHAT_PROGRAM_KEYS as readonly string[]).includes(programKey);
}

/**
 * @param {string} programKey - The key of the program in Herdr's program table.
 * @returns {boolean} True when the title the program gives its terminal tells its session, or that it went to another one.
 */
export const isBoundByTitle = (programKey: string): boolean => BOUND_BY_TITLE.has(programKey);

const BOUND_BY_TITLE: ReadonlySet<string> = new Set([
  OPENCODE_KEY,
  CODEX_KEY,
  COPILOT_KEY,
  GROK_KEY,
  OH_MY_PI_KEY,
  KIMI_KEY,
  COMMAND_CODE_KEY,
]);
