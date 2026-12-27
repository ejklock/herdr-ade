// How a Codex terminal is bound to its session: from what Codex told herdr-core of it, from the session its process has
// open, or from the name in its terminal's title. The helper's `codex_session.rs` says what each is worth. Where none tells
// it, a person chooses.
import { codexSessionIdOf, codexSessionRootOf, isCodexSessionId } from "@herdr-ade/agent-codex";
import { boundByFile, type BindHarness, type FileHarness } from "./bind.ts";
import type { ChoiceHarness } from "./choice.ts";

const CODEX_FILES: FileHarness = {
  agent: "codex",
  command: "codex-session",
  names: (sessionId, file) => codexSessionIdOf(file) === sessionId,
  cantTell: "Codex has more than one conversation, and the title of its terminal names none of them alone",
  tellsNoneBeforeAMessage: false,
  readsTitle: true,
};

/** Codex's terminals. The foreground is not checked: Herdr named the program Codex, and npm's Codex runs under a `node`. */
export const CODEX_BIND: BindHarness = boundByFile(CODEX_FILES);

/** The sessions of a folder in Codex's own, for a person to choose from. */
export const CODEX_CHOICE: ChoiceHarness = {
  agent: "codex",
  asks: (sessions, folder, most) => ["codex-sessions", sessions, folder, String(most)],
  isSession: isCodexSessionId,
  isTranscript: (id, path) =>
    codexSessionRootOf(path) !== undefined && codexSessionIdOf(path.slice(path.lastIndexOf("/") + 1)) === id,
};
