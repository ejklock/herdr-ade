// How a Grok terminal is bound to its session: from the sessions Grok lists as open in each process, and of several by the
// one its log says came on the screen last. The helper's `grok_session.rs` has the rules, and what Grok writes nowhere.
import { isGrokSessionId, isGrokTranscript } from "@herdr-ade/agent-grok";
import { boundByFile, type BindHarness, type FileHarness } from "./bind.ts";

const GROK_FILES: FileHarness = {
  agent: "grok",
  command: "grok-session",
  names: (sessionId, file, folder) => isGrokTranscript(sessionId, `${folder}/${file}`),
  isSession: isGrokSessionId,
  cantTell: "Grok has no conversation open in this terminal, or several and does not say which one is on the screen",
  tellsNoneBeforeAMessage: false,
  tellsWindow: true,
  // `/new` clears the title at once, long before a turn ends.
  movesWithTitle: true,
};

/** Grok's terminals. The foreground is not checked: Herdr named the program Grok. */
export const GROK_BIND: BindHarness = boundByFile(GROK_FILES);
