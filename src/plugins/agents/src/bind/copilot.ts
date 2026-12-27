// How a Copilot CLI terminal is bound to its session: from what Copilot told herdr-core of it, and where it told
// nothing, as on a new screen, from the sessions it holds and the title of its terminal. The helper's `copilot_session.rs` has the rules.
import { isCopilotSessionId, isCopilotTranscript } from "@herdr-ade/agent-copilot";
import { boundByFile, type BindHarness, type FileHarness } from "./bind.ts";

const COPILOT_FILES: FileHarness = {
  agent: "copilot",
  command: "copilot-session",
  names: (sessionId, file, folder) => isCopilotTranscript(sessionId, `${folder}/${file}`),
  isSession: isCopilotSessionId,
  cantTell: "Copilot told Herdr no conversation, and its title does not name one of those it has open",
  tellsNoneBeforeAMessage: false,
  readsTitle: true,
};

/** Copilot's terminals. The foreground is not checked: Herdr named the program Copilot, which npm runs under a `node`. */
export const COPILOT_BIND: BindHarness = boundByFile(COPILOT_FILES);
