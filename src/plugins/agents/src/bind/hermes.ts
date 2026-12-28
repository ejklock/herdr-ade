// How a Hermes terminal is bound to its session: from what Hermes told herdr-core of it. The helper's `hermes/session.rs` has the
// rules.
import { isHermesSessionId, isHermesStore } from "@herdr-ade/agent-hermes";
import { boundByFile, type BindHarness, type FileHarness } from "./bind.ts";

const HERMES_FILES: FileHarness = {
  agent: "hermes",
  command: "hermes-session",
  // Every session of a profile is in the one database.
  names: (_sessionId, _file, _folder, path) => isHermesStore(path),
  isSession: isHermesSessionId,
  cantTell: "Hermes has told Herdr no conversation for this terminal",
  cantRead: "this version of Hermes keeps its conversations in a way the chat can't read yet",
  // The helper says so itself for a process whose session is not saved yet, and nothing when it cannot be told.
  tellsNoneBeforeAMessage: false,
};

/** Hermes' terminals. The foreground is not checked: Herdr named the program Hermes. */
export const HERMES_BIND: BindHarness = boundByFile(HERMES_FILES);
