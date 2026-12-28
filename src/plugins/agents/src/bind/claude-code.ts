// How a Claude Code terminal is bound to its session: from Claude Code's own session file, whose start time has to be the
// process's.
import { isClaudeCode } from "@herdr-ade/agent-claude-code";
import { boundByFile, type BindHarness, type FileHarness } from "./bind.ts";

const CLAUDE_CODE_FILES: FileHarness = {
  agent: "claude-code",
  command: "bind",
  names: (sessionId, file) => file === `${sessionId}.jsonl`,
  cantTell: "the helper could not tell which session the terminal is in",
  tellsNoneBeforeAMessage: false,
  tellsOpening: true,
};

/** Claude Code's terminals, told from its own session files. */
export const CLAUDE_CODE_BIND: BindHarness = boundByFile(CLAUDE_CODE_FILES, ({ foreground }) =>
  isClaudeCode(foreground) ? undefined : "the terminal's foreground program is not Claude Code",
);
