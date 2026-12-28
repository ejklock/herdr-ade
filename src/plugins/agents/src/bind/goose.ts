// How a goose terminal is bound to its session: from how the process was started and the times goose's one database holds.
// The helper's `goose/session.rs` has the rules.
import { isGooseSessionId, isGooseStore } from "@herdr-ade/agent-goose";
import { boundByFile, type BindHarness, type FileHarness } from "./bind.ts";
import type { ChoiceHarness } from "./choice.ts";

const GOOSE_FILES: FileHarness = {
  agent: "goose",
  command: "goose-session",
  // Every session is in the one database.
  names: (_sessionId, _file, _folder, path) => isGooseStore(path),
  isSession: isGooseSessionId,
  cantTell: "goose tells no program which of its conversations this terminal is in",
  cantRead: "this version of goose keeps its conversations in a way the chat can't read yet",
  // goose makes its session as it starts.
  tellsNoneBeforeAMessage: false,
};

/** goose's terminals. The foreground is not checked: Herdr named the program goose. */
export const GOOSE_BIND: BindHarness = boundByFile(GOOSE_FILES);

/** The sessions of a folder in goose's database, for a person to choose from. */
export const GOOSE_CHOICE: ChoiceHarness = {
  agent: "goose",
  asks: (database, folder, most) => ["goose-sessions", database, folder, String(most)],
  isSession: isGooseSessionId,
};
