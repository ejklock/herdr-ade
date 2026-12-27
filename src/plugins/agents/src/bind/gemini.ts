// How a Gemini CLI terminal is bound to its conversation. Gemini tells nobody which one it is in: the helper's
// `gemini_session.rs` says how it is told from what Gemini writes in the folder's own, and when it is not. A person chooses
// then.
import { geminiFileHolds, geminiSessionRootOf, isGeminiSessionId } from "@herdr-ade/agent-gemini";
import { boundByFile, type BindHarness, type FileHarness } from "./bind.ts";
import type { ChoiceHarness } from "./choice.ts";

const GEMINI_FILES: FileHarness = {
  agent: "gemini",
  command: "gemini-session",
  names: geminiFileHolds,
  isSession: isGeminiSessionId,
  cantTell:
    "Gemini does not say which conversation this terminal is in, and more than one or none of the folder's fits",
  tellsNoneBeforeAMessage: false,
};

/** Gemini's terminals. The foreground is not checked: Herdr named the program Gemini, which runs under a `node`. */
export const GEMINI_BIND: BindHarness = boundByFile(GEMINI_FILES);

/** The conversations of a folder in Gemini's own, for a person to choose from. */
export const GEMINI_CHOICE: ChoiceHarness = {
  agent: "gemini",
  asks: (conversations, folder, most) => ["gemini-sessions", conversations, folder, String(most)],
  isSession: isGeminiSessionId,
  isTranscript: (id, path) =>
    geminiSessionRootOf(path) !== undefined && geminiFileHolds(id, path.slice(path.lastIndexOf("/") + 1)),
};
