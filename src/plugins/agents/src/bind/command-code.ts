// How a Command Code terminal is bound to its session: from the record Command Code keeps of each of its processes. The helper's
// `command_code_session.rs` has the rules.
import { boundByFile, type BindHarness, type FileHarness } from "./bind.ts";

const COMMAND_CODE_FILES: FileHarness = {
  agent: "command-code",
  command: "command-code-session",
  names: (sessionId, file) => file === `${sessionId}.jsonl`,
  cantTell: "Command Code keeps no record of the conversation in this terminal",
  // The record is there half a second after the start, and tells the session before its first message.
  tellsNoneBeforeAMessage: false,
  // The title is the session's: it is another one at once after `/clear` and `/resume`.
  movesWithTitle: true,
};

/** Command Code's terminals. The foreground is not checked: Herdr named the program Command Code. */
export const COMMAND_CODE_BIND: BindHarness = boundByFile(COMMAND_CODE_FILES);
