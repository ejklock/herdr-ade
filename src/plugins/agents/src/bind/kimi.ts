// How a Kimi Code terminal is bound to its session: from what Kimi told herdr-core of it. The helper's `kimi_session.rs` has
// the rules.
import { isKimiSessionId, isKimiTranscript } from "@herdr-ade/agent-kimi";
import { boundByFile, type BindHarness, type FileHarness } from "./bind.ts";

const KIMI_FILES: FileHarness = {
  agent: "kimi",
  command: "kimi-session",
  // The name of the file and of its folder are the same for every session.
  names: (sessionId, _file, _folder, path) => isKimiTranscript(sessionId, path),
  isSession: isKimiSessionId,
  cantTell: "Kimi Code has told Herdr no conversation for this terminal",
  // Kimi 2.11.1 tells its session after its first message, and takes it back at `/new`.
  tellsNoneBeforeAMessage: true,
  // The title is the session's: it is another one at once after `/sessions` and `/fork`.
  movesWithTitle: true,
};

/** Kimi Code's terminals. The foreground is not checked: Herdr named the program Kimi Code. */
export const KIMI_BIND: BindHarness = boundByFile(KIMI_FILES);
