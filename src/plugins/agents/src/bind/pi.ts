// How the terminals of Pi, and of the agents that keep its format and tell herdr-core of their session as it does, are
// bound: from what each told herdr-core, kept under the process that told it. The foreground is not checked: Herdr named
// the program, and the record is the process's own. The helper's `pi_session.rs` has what each of them tells.
import { piSessionIdOf } from "@herdr-ade/agent-pi";
import { boundByFile, type BindHarness, type FileHarness } from "./bind.ts";

const boundAsPi = (harness: Omit<FileHarness, "names">): BindHarness =>
  boundByFile({ ...harness, names: (sessionId, file) => piSessionIdOf(file) === sessionId });

/** Pi's terminals. Pi reports a conversation once its first message is written, from version 1.7 on. */
export const PI_BIND: BindHarness = boundAsPi({
  agent: "pi",
  command: "pi-session",
  cantTell: "Pi 1.7 or newer tells Herdr its conversation once the first message is sent, and none was told yet",
  tellsNoneBeforeAMessage: true,
});

/** PiG's terminals. PiG reports as Pi does, and takes its report back on `/new`. */
export const PIG_BIND: BindHarness = boundAsPi({
  agent: "pig",
  command: "pig-session",
  cantTell: "PiG tells Herdr its conversation once the first message is sent, and none was told yet",
  tellsNoneBeforeAMessage: true,
});

/** oh-my-pi's terminals. It reports the file of its session from the first message on, and that of the next one at once. */
export const OH_MY_PI_BIND: BindHarness = boundAsPi({
  agent: "oh-my-pi",
  command: "omp-session",
  cantTell: "oh-my-pi tells Herdr its conversation once the first message is sent, and none was told yet",
  tellsNoneBeforeAMessage: true,
  // Its title holds the session's name, so `/new` and `/resume` change it.
  movesWithTitle: true,
});

/** Prime's terminals. Prime reports the file of its session from the start, and none while it shows its list of them. */
export const PRIME_BIND: BindHarness = boundAsPi({
  agent: "prime",
  command: "prime-session",
  cantTell: "Prime told Herdr no conversation, as while it shows its list of them",
  tellsNoneBeforeAMessage: false,
});
