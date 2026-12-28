// How a Crush terminal is bound to its session: from what Crush told herdr-core of it. The helper's `crush/session.rs` has the
// rules.
import { isCrushSessionId, isCrushStore } from "@herdr-ade/agent-crush";
import { boundByFile, type BindHarness, type FileHarness } from "./bind.ts";

const CRUSH_FILES: FileHarness = {
  agent: "crush",
  command: "crush-session",
  // Every session of a project is in the one database.
  names: (_sessionId, _file, _folder, path) => isCrushStore(path),
  isSession: isCrushSessionId,
  cantTell: "Crush has told Herdr no conversation for this terminal",
  cantRead: "this version of Crush keeps its conversations in a way the chat can't read yet",
  // The helper says so itself for a process that is in a new conversation, and nothing when it cannot be told.
  tellsNoneBeforeAMessage: false,
};

/** Crush's terminals. The foreground is not checked: Herdr named the program Crush. */
export const CRUSH_BIND: BindHarness = boundByFile(CRUSH_FILES);
