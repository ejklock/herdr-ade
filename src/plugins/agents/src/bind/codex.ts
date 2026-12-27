// How a Codex terminal is bound to its session: from what Codex told herdr-core of it, or from the session its process
// has open. The helper's `codex_session.rs` says what each is worth. Where neither tells, as after `/new`, a person chooses.
import { codexSessionIdOf, codexSessionRootOf, isCodexSessionId } from "@herdr-ade/agent-codex";
import { boundByFile, type BindHarness, type FileHarness } from "./bind.ts";
import type { ChoiceHarness } from "./choice.ts";

const CODEX_FILES: FileHarness = {
  agent: "codex",
  command: "codex-session",
  names: (sessionId, file) => codexSessionIdOf(file) === sessionId,
  cantTell: "Codex has more than one conversation open here, or keeps it in a shared process, and does not say which",
  tellsNoneBeforeAMessage: false,
};

/** Codex's terminals. The foreground is not checked: Herdr named the program Codex, and npm's Codex runs under a `node`. */
export const CODEX_BIND: BindHarness = boundByFile(CODEX_FILES);

/**
 * What Codex puts before its title while it works or waits for the person (`tui/src/chatwidget/status_surfaces.rs` of
 * 0.180.0): a frame of its spinner, which changes ten times a second, or a request that blinks.
 */
const ACTIVITY = /^(?:[\u2800-\u28ff]|\[ [!.] \] Action Required)(?: \| | |$)/;

/** The sessions of a folder in Codex's own, for a person to choose from. */
export const CODEX_CHOICE: ChoiceHarness = {
  agent: "codex",
  asks: (sessions, folder, most) => ["codex-sessions", sessions, folder, String(most)],
  isSession: isCodexSessionId,
  isTranscript: (id, path) =>
    codexSessionRootOf(path) !== undefined && codexSessionIdOf(path.slice(path.lastIndexOf("/") + 1)) === id,
  steadyTitle: (title) => title.replace(ACTIVITY, ""),
};
