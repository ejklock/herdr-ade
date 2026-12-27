// How an Antigravity terminal is bound to its conversation: from the lock its process holds open in `presence` while it is in
// one. The helper's `antigravity_session.rs` has the rules. The title is no sign of another conversation: agy 1.6.4 draws one
// only from its first request on, and none before it, through `/clear`, `/resume` and `/fork`.
import { isAntigravityConversationId, isAntigravityTranscript } from "@herdr-ade/agent-antigravity";
import { boundByFile, type BindHarness, type FileHarness } from "./bind.ts";

const ANTIGRAVITY_FILES: FileHarness = {
  agent: "antigravity",
  command: "antigravity-session",
  names: (id, _file, _folder, path) => isAntigravityTranscript(id, path),
  isSession: isAntigravityConversationId,
  cantTell: "Antigravity has no conversation open in this terminal, or runs in a server that it shares with others",
  // The helper names the conversation still to come when the process holds none, and nothing when it cannot be told.
  tellsNoneBeforeAMessage: false,
};

/** Antigravity's terminals. The foreground is not checked: Herdr named the program Antigravity. */
export const ANTIGRAVITY_BIND: BindHarness = boundByFile(ANTIGRAVITY_FILES);
