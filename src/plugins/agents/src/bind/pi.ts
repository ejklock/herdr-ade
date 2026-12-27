// How a Pi terminal is bound to its session: from what Pi told herdr-core of it, kept under the process that told it.
import { piSessionIdOf } from "@herdr-ade/agent-pi";
import { boundByFile, type BindHarness, type FileHarness } from "./bind.ts";

const PI_FILES: FileHarness = {
  agent: "pi",
  command: "pi-session",
  names: (sessionId, file) => piSessionIdOf(file) === sessionId,
  cantTell: "Pi 1.7 or newer tells Herdr its conversation once the first message is sent, and none was told yet",
  tellsNoneBeforeAMessage: true,
};

/**
 * Pi's terminals, told from what Pi reports to herdr-core. Pi reports a conversation once its first message is written,
 * from version 1.7 on. The foreground is not checked: Herdr named the program Pi, and the record is the process's own.
 */
export const PI_BIND: BindHarness = boundByFile(PI_FILES);
