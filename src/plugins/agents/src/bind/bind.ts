// Binds a Herdr terminal to the session and transcript of the agent in it, asking the reader helper on the terminal's own
// machine, which answers only from exact evidence. What a harness's evidence is stands in a file of its own beside this one.
import type {
  Foreground,
  HelperRun,
  HelperRunner,
  HelperRunners,
  HelperTarget,
  MachineSystem,
} from "@herdr-ade/agent-port";
import { isWindowsAbsolutePath } from "#helper/runner.ts";
import { steadyTitle } from "./title.ts";

/**
 * A Herdr terminal to bind: where its helper runs, what runs in its foreground, how many turns it has finished and the
 * title its program gave it, absent when Herdr says none.
 */
export type BindableTerminal = HelperTarget & { foreground: Foreground; turn: number; title?: string };

/**
 * What the terminal's agent is in: its session and the file its conversation is written to, or the database it is one of
 * many in; or why that is not known. A bound session's `askedAt` is the time, by its binder's clock, the reading it comes
 * from was asked for, which an answer given again from memory keeps; one with a `chosenFrom` was told by a person and not
 * by evidence, out of the conversations kept there. Its `windowSize` is how many tokens the model's context holds, for an
 * agent that tells it beside the transcript, and its `openedAt` when the agent's program was opened, in milliseconds since
 * 1970, for one that tells that.
 * A can't-tell that carries a `sessionId` knows the session but not yet a transcript: the agent has not written it. One
 * that `mayBeEmpty` comes from an agent that names no conversation until its first message, and named none.
 * One with a `store` comes from an agent whose conversations are kept there, for a person to choose from; `among` names
 * the ones the evidence points at, for an agent that tells more than one, and says whether the agent went on to one that
 * nothing names, or may have gone on to a newer one (`mayHaveLeft`).
 */
export type Binding =
  | {
      kind: "bound";
      agent: string;
      sessionId: string;
      transcript: string;
      askedAt?: number;
      chosenFrom?: string;
      windowSize?: number;
      openedAt?: number;
    }
  | { kind: "cant-tell"; reason: string; sessionId?: string; mayBeEmpty?: true; store?: string; among?: string };

/** What stands among the ids for a conversation the agent went on to and that nothing names; the time it did so follows it. */
const ANOTHER = "another";

/** What stands among the ids when one of them is newer than the one the agent was in and may be its own by now. */
const NEWER = "newer";

/**
 * Whether the agent left a conversation, or may have, though what is told does not say which one it is in: what is written
 * to it would then land where the chat does not show.
 *
 * @param {Binding} binding - What is told of the terminal.
 * @param {string} sessionId - The conversation it was in.
 * @returns {boolean} True when the agent went on to another one and this one is not among those that fit, or when a newer
 *   one may be its own; false whenever the ask failed or the evidence only became too little.
 */
export function mayHaveLeft(binding: Binding, sessionId: string): boolean {
  const among = binding.kind === "bound" ? [] : (binding.among ?? "").split(" ");
  return among.includes(NEWER) || (among.includes(ANOTHER) && !among.includes(sessionId));
}

/** How long one ask may take once the helper is installed on a slow or distant machine. */
const ASK_TIMEOUT_MS = 5000;

/** Linux's largest process id is 4194303 (2^22 - 1), and macOS's is smaller. */
const PID_LIMIT = 4_194_304;

/** A Windows process id is a 32-bit number. */
const WINDOWS_PID_MAX = 4_294_967_295;

const CANT_TELL_ANSWER = "can't tell";
const NO_TRANSCRIPT_YET_PREFIX = "no transcript yet ";
const WINDOW = /^window ([1-9]\d{0,11})$/;
const OPENED = /^opened ([1-9]\d{0,14})$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONTROL_CHARACTER = /\p{Cc}/u;

const isUuid = (id: string): boolean => UUID.test(id);

const cantTell = (reason: string): Binding => ({ kind: "cant-tell", reason });

/** How the terminals of one harness are bound. */
export type BindHarness = {
  /** Why a terminal is not asked about; undefined for one the helper can be asked about. */
  refuses(terminal: BindableTerminal): string | undefined;
  /** The helper's command and arguments that tell the session of a process of the harness. */
  asks(terminal: BindableTerminal, pid: number): string[];
  /** The binding the helper's output states, on a machine of a system that may not be known. */
  answer(stdout: string, system: MachineSystem | undefined): Answer;
  /** Whether another title is a sign of another session, so the helper is asked again at once though it is not told the title. */
  movesWithTitle?: true;
};

/** A harness that keeps each session in a file of its own, which the helper names below the session. */
export type FileHarness = {
  agent: string;
  /** The helper's command that tells the session of a process of the harness. */
  command: string;
  /** Whether the name of a file and of the folder it is in, or its whole path, are the ones of the session's transcript. */
  names(sessionId: string, file: string, folder: string, path: string): boolean;
  /** Whether a text is the id of one of the harness's sessions; a UUID when absent. */
  isSession?(id: string): boolean;
  /** What a person reads when the helper cannot tell the session. */
  cantTell: string;
  /** What a person reads when the helper knows no way to read what the harness keeps; absent for one it never says so of. */
  cantRead?: string;
  /** Whether the helper's "can't tell" is also its answer for a process that had no message yet. */
  tellsNoneBeforeAMessage: boolean;
  /** Whether the title of the terminal, where there is one, helps to tell the session. */
  readsTitle?: true;
  /** Whether the helper may tell the size of the model's context below the file. */
  tellsWindow?: true;
  /** Whether the helper may tell when the agent was opened below the file. */
  tellsOpening?: true;
  movesWithTitle?: BindHarness["movesWithTitle"];
};

/**
 * How the terminals of a harness that keeps a file per session are bound.
 *
 * @param {FileHarness} harness - The helper's command, the names of the files and the words for a person.
 * @param {BindHarness["refuses"]} [refuses] - Why a terminal is not asked about; by default none is refused, as Herdr
 *   named the program.
 * @returns {BindHarness} What a `TerminalBinder` binds them by.
 */
export const boundByFile = (harness: FileHarness, refuses: BindHarness["refuses"] = () => undefined): BindHarness => ({
  refuses,
  asks: ({ title = "" }, pid) => [
    harness.command,
    String(pid),
    ...(harness.readsTitle === true && title !== "" ? [title] : []),
  ],
  answer: (stdout, system) => answerOf(stdout, { harness, system }),
  ...(harness.movesWithTitle === true ? { movesWithTitle: true } : {}),
});

const isWholePid = (pid: number): boolean => Number.isInteger(pid) && pid >= 1 && pid <= WINDOWS_PID_MAX;

/** How long a temporary failure is answered again from memory before the helper is asked once more. */
const RETRY_AFTER_MS = 10_000;

/**
 * How long a session is answered again from memory on the same pid and turn. Claude Code can move to another session
 * in the same process without a turn ending (`/resume`, a fork, `/clear` while a background command keeps the agent
 * working), so a kept session is asked about again after this long.
 */
export const SESSION_KEPT_MS = 20_000;

/**
 * How long the helper's own "can't tell" is answered again from memory on the same pid and turn. Claude Code writes its
 * session file only after the first message, so a terminal that could not be told apart at the start can be told later
 * in the same turn; this is shorter than the chat's 10 s ask while it shows "can't tell", so each of those asks reaches
 * the helper.
 */
export const CANT_TELL_KEPT_MS = 5_000;

/**
 * An answer, and how long it is answered again from memory: 20 seconds for a session, 5 seconds for the helper's own
 * "can't tell", not at all for a session with no transcript yet.
 */
export type Answer = { binding: Binding; keptForMs: number };

/**
 * The terminal's remembered answer and what it was asked for: the helper's arguments, with the title where another one is a
 * sign of another session, as one text, and the turn.
 * `retryAt` is undefined while the ask runs, then the time from which the ask is made again.
 */
type Remembered = { asked: string; turn: number; binding: Promise<Binding>; retryAt: number | undefined };

/**
 * @param {string} reason - Why the session is not known now.
 * @returns {Answer} A can't tell that is asked about again soon, since what failed may pass.
 */
export const temporary = (reason: string): Answer => ({ binding: cantTell(reason), keptForMs: RETRY_AFTER_MS });

/**
 * The first line of a helper's complaint.
 *
 * @param {string} stderr - What the helper wrote to its standard error.
 * @returns {string} The complaint after a colon and a space, or the empty string when there is none.
 */
const complaintOf = (stderr: string): string => {
  const first = stderr.trim().split("\n")[0] ?? "";
  return first === "" ? "" : `: ${first}`;
};

/** The helper's answer for a database of a shape it does not know. */
const UNKNOWN_SCHEMA = "unknown schema";

/** Where an answer comes from: the harness asked about, and the system of the machine the helper ran on, when it is known. */
type AskedOf = { harness: FileHarness; system: MachineSystem | undefined };

/**
 * @param {string} path - A path a helper answered.
 * @param {MachineSystem | undefined} system - The system of the machine it ran on, when it is known.
 * @returns {boolean} True when the path is absolute and holds no control character, written the way the machine's system
 *   writes paths: from a slash, with slashes, on a Unix machine or one whose system is not known; from a drive, with
 *   backslashes, on a Windows machine.
 */
export const isAbsoluteOn = (path: string, system: MachineSystem | undefined): boolean =>
  !CONTROL_CHARACTER.test(path) && (system === "windows" ? isWindowsAbsolutePath(path) : path.startsWith("/"));

/** Whether a path is one of the machine's and names the session's own transcript. */
function isTranscriptOf(sessionId: string, path: string, { harness, system }: AskedOf): boolean {
  if (!isAbsoluteOn(path, system)) return false;
  const [folder = "", file = ""] = path.split(system === "windows" ? "\\" : "/").slice(-2);
  return harness.names(sessionId, file, folder, path);
}

/**
 * The binding a helper's `bind` answer states.
 *
 * @param {string} stdout - What the helper printed: the session id and below it the transcript's path, or why not.
 * @param {AskedOf} of - The harness asked about and the machine's system.
 * @returns {Answer} Bound when the answer is exactly those two lines and they agree, kept 20 s; can't tell, kept 5 s,
 *   when the helper says so; can't tell with the session id, asked again at the next ask, when the helper says that
 *   session has no transcript yet; any other answer is a temporary can't tell that says why.
 */
function answerOf(stdout: string, of: AskedOf): Answer {
  const lines = (stdout.endsWith("\n") ? stdout.slice(0, -1) : stdout).split("\n");
  const [first, ...rest] = lines;
  if (first === CANT_TELL_ANSWER) return untoldOf(rest, of);
  if (first === UNKNOWN_SCHEMA && rest.length === 0 && of.harness.cantRead !== undefined)
    return { binding: cantTell(of.harness.cantRead), keptForMs: SESSION_KEPT_MS };
  if (lines.length === 1 && first?.startsWith(NO_TRANSCRIPT_YET_PREFIX) === true)
    return noTranscriptYetOf(first.slice(NO_TRANSCRIPT_YET_PREFIX.length));
  return boundOf(lines, of);
}

/**
 * The can't tell a helper's answer states.
 *
 * @param {string[]} below - The lines below "can't tell": none, or the folder the harness's sessions are kept in and then
 *   the id of each one the process has open, followed by ` empty` for one with no message yet. That one is likely the
 *   conversation on screen, so the chat is an empty one, with the others to choose from.
 * @param {AskedOf} of - The harness asked about and the machine's system.
 * @returns {Answer} Can't tell, kept 5 s, with the folder and the ids where the helper gave them.
 */
function untoldOf([store, ...open]: string[], { harness, system }: AskedOf): Answer {
  const binding: Binding = {
    kind: "cant-tell",
    reason: harness.cantTell,
    ...(harness.tellsNoneBeforeAMessage || open.some((id) => id.endsWith(" empty")) ? { mayBeEmpty: true } : {}),
    ...(store !== undefined && isAbsoluteOn(store, system) ? { store, among: open.join(" ") } : {}),
  };
  return { binding, keptForMs: CANT_TELL_KEPT_MS };
}

/** What a line below the transcript's path tells, for a harness that tells it; undefined for any other line. */
function toldBelow(line: string, harness: FileHarness): { windowSize?: number; openedAt?: number } | undefined {
  const window = harness.tellsWindow === true ? WINDOW.exec(line)?.[1] : undefined;
  if (window !== undefined) return { windowSize: Number(window) };
  const opened = harness.tellsOpening === true ? OPENED.exec(line)?.[1] : undefined;
  return opened === undefined ? undefined : { openedAt: Number(opened) };
}

/**
 * The binding a helper's answer states.
 *
 * @param {string[]} lines - The answer's lines: the session id, then the transcript's path, and for a harness that tells it
 *   `window <tokens>`, the size of the model's context, or `opened <ms>`, when the agent's program was opened.
 * @param {AskedOf} of - The harness asked about and the machine's system.
 * @returns {Answer} Bound, kept 20 s, when there are exactly those lines and they agree; otherwise a temporary
 *   can't tell that says the answer was malformed.
 */
function boundOf(lines: string[], of: AskedOf): Answer {
  const [sessionId, transcript, third] = lines;
  const told = third === undefined ? {} : toldBelow(third, of.harness);
  if (
    lines.length > 3 ||
    told === undefined ||
    sessionId === undefined ||
    transcript === undefined ||
    !(of.harness.isSession ?? isUuid)(sessionId) ||
    !isTranscriptOf(sessionId, transcript, of)
  ) {
    return temporary("the helper's answer was not a session id and the path of its transcript");
  }
  return {
    binding: { kind: "bound", agent: of.harness.agent, sessionId, transcript, ...told },
    keptForMs: SESSION_KEPT_MS,
  };
}

/**
 * The can't-tell a helper's "no transcript yet" answer states. The session has no transcript until its first message
 * is written, so the answer is not kept: the next ask goes to the helper again.
 *
 * @param {string} sessionId - What followed the answer's words.
 * @returns {Answer} Can't tell with the session id when it is a UUID; otherwise a temporary can't tell that says the
 *   answer was malformed.
 */
function noTranscriptYetOf(sessionId: string): Answer {
  if (!isUuid(sessionId)) return temporary("the helper's answer was not a session id and the path of its transcript");
  return { binding: { kind: "cant-tell", reason: "the conversation has no transcript yet", sessionId }, keptForMs: 0 };
}

/**
 * What a helper run says about the terminal's session.
 *
 * @param {HelperRun} run - The runner's answer.
 * @param {BindHarness} harness - The harness asked about.
 * @param {MachineSystem | undefined} system - The machine's system, when it is known.
 * @returns {Answer} The answer the run's output states; a run that did not happen or did not succeed is a temporary
 *   can't tell, since the machine may answer next time.
 */
function answerOfRun(run: HelperRun, harness: BindHarness, system: MachineSystem | undefined): Answer {
  if (run.kind !== "ran") return temporary(run.message);
  if (run.code !== 0) return temporary(`the reader helper exited with code ${run.code}${complaintOf(run.stderr)}`);
  return harness.answer(run.stdout, system);
}

/** Runs `hc` with the arguments; may reject when it cannot run. */
export type HcRun = (args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>;

/** What `hc get` says about a terminal, or why it could not. */
export type Described =
  | { kind: "described"; foreground: Foreground; turn: number; title?: string }
  | { kind: "failed"; reason: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The foreground process of an `hc get --json` answer; null when it names none or not one a binder can use. */
function foregroundOf(value: unknown): Foreground {
  if (!isRecord(value)) return null;
  const { pid, name, argv, cwd } = value;
  if (
    typeof pid !== "number" ||
    typeof name !== "string" ||
    !Array.isArray(argv) ||
    !argv.every((item) => typeof item === "string")
  )
    return null;
  const found = { pid, name, argv: argv.map(String) };
  return typeof cwd === "string" || cwd === null ? { ...found, cwd } : found;
}

/**
 * Asks Herdr about a terminal with `hc get <terminal> --json`: the foreground process a binder needs, the turns the
 * terminal has finished and the title its program gave it.
 *
 * @param {HcRun} hc - Runs `hc`.
 * @param {string} terminal - Herdr's id of the terminal.
 * @param {number} turn - The turn to give when the answer names none.
 * @returns {Promise<Described>} The foreground process (null when `hc` names none a binder can use), the turn and the title, when it has one; or why `hc` could not say (it could not run, exited with a failure, or answered something that is not a terminal).
 *   Never rejects.
 */
export async function describeTerminal(hc: HcRun, terminal: string, turn: number): Promise<Described> {
  let run: { code: number; stdout: string; stderr: string };
  try {
    run = await hc(["get", terminal, "--json"]);
  } catch (error) {
    return { kind: "failed", reason: error instanceof Error ? error.message : String(error) };
  }
  if (run.code !== 0)
    return { kind: "failed", reason: run.stderr.trim().split("\n")[0] || `hc exited with code ${run.code}` };
  let parsed: unknown;
  try {
    parsed = JSON.parse(run.stdout);
  } catch {
    return { kind: "failed", reason: "its answer is not JSON" };
  }
  if (!isRecord(parsed)) return { kind: "failed", reason: "its answer is not a terminal" };
  const { turn: answered, title } = parsed;
  return {
    kind: "described",
    foreground: foregroundOf(parsed["foreground"]),
    turn: typeof answered === "number" && Number.isInteger(answered) ? answered : turn,
    ...(typeof title === "string" ? { title: steadyTitle(title) } : {}),
  };
}

/** Binds the terminals of one harness to their sessions, asking each terminal's helper once per question and turn. */
export class TerminalBinder {
  private readonly harness: BindHarness;
  private readonly runners: HelperRunners;
  private readonly now: () => number;
  private readonly remembered = new Map<string, Remembered>();

  /**
   * @param {BindHarness} harness - How the harness's sessions are asked for and its transcripts named.
   * @param {HelperRunners} runners - The helper runner of each terminal's machine.
   * @param {() => number} now - The clock, in milliseconds: it gives the time the helper is asked, which a bound answer
   *   carries, and the time an answer is kept until.
   */
  constructor(harness: BindHarness, runners: HelperRunners, now: () => number = Date.now) {
    this.harness = harness;
    this.runners = runners;
    this.now = now;
  }

  /**
   * The session and transcript of the terminal's agent. The helper is asked once for a foreground pid (and the title,
   * for a harness told from it) and turn, however many times this is called, and again when any changes: a higher turn
   * is how a cleared conversation, which starts a new session in the same process, is found. The helper's own "can't tell" is kept for 5 seconds, less
   * than the chat's 10 s ask while it shows "can't tell", so each of those asks reaches the helper; a
   * session is kept for 20 seconds, less than the chat's 30 s recheck so that recheck always reaches the helper, since the process can move to another session within one turn. A session whose transcript is not written yet is not kept: every call asks the helper again, so the
   * caller's own pace sets how soon the transcript is found. A failure that may pass (no helper on the machine,
   * an unreachable machine, a helper that exited non-zero, an answer that is no binding) is kept for 10 seconds only,
   * so a caller that polls asks a failing machine at most once in that time.
   *
   * @param {BindableTerminal} terminal - The terminal, its machine and its foreground process and turn.
   * @returns {Promise<Binding>} Bound with the session id, the transcript's absolute path and the time the helper was
   *   asked; or can't tell, with the reason (another program, an unusable pid, no helper on the machine, or the helper
   *   could not tell), and the session id when the session has no transcript yet; never rejects.
   */
  async bindTerminal(terminal: BindableTerminal): Promise<Binding> {
    const { foreground } = terminal;
    const refusal = this.harness.refuses(terminal);
    if (refusal !== undefined) return cantTell(refusal);
    if (foreground === null) return cantTell("Herdr does not say which process runs in the terminal");
    const pid = foreground.pid;
    // Only a pid that Linux could not have given waits for the machine's system, so an ordinary pid is asked for at once.
    const refused = !isWholePid(pid) || (pid >= PID_LIMIT && (await this.runnerOf(terminal).system?.()) !== "windows");
    if (refused) return cantTell(`the foreground pid is not a process id the helper accepts: ${pid}`);
    const args = this.harness.asks(terminal, pid);
    return this.kept(terminal, args) ?? this.askAndKeep(terminal, args);
  }

  private runnerOf(terminal: BindableTerminal): HelperRunner {
    return this.runners.runnerFor({ terminal: terminal.terminal, machine: terminal.machine, local: terminal.local });
  }

  private questionOf({ title = "" }: BindableTerminal, args: readonly string[]): string {
    return [...args, ...(this.harness.movesWithTitle === true ? [title] : [])].join("\0");
  }

  /** The answer kept for this terminal, question and turn that still holds; undefined when the helper is to be asked. */
  private kept(terminal: BindableTerminal, args: string[]): Promise<Binding> | undefined {
    const earlier = this.remembered.get(terminal.terminal);
    if (earlier === undefined || earlier.asked !== this.questionOf(terminal, args) || earlier.turn !== terminal.turn)
      return undefined;
    return earlier.retryAt === undefined || this.now() < earlier.retryAt ? earlier.binding : undefined;
  }

  private askAndKeep(terminal: BindableTerminal, args: string[]): Promise<Binding> {
    const entry: Remembered = {
      asked: this.questionOf(terminal, args),
      turn: terminal.turn,
      binding: Promise.resolve(cantTell("not asked")),
      retryAt: undefined,
    };
    // Read before the ask: a helper that answers late says where the terminal was when it was asked, not when it answered.
    const askedAt = this.now();
    entry.binding = this.ask(terminal, args).then((answer) => {
      entry.retryAt = this.now() + answer.keptForMs;
      return answer.binding.kind === "bound" ? { ...answer.binding, askedAt } : answer.binding;
    });
    this.remembered.set(terminal.terminal, entry);
    return entry.binding;
  }

  /**
   * Drops what is remembered of a terminal, for a caller whose terminal closed.
   *
   * @param {string} terminal - The terminal's id, as given to `bindTerminal`.
   */
  forget(terminal: string): void {
    this.remembered.delete(terminal);
  }

  private async ask(terminal: BindableTerminal, args: string[]): Promise<Answer> {
    try {
      const runner = this.runnerOf(terminal);
      const run = await runner.run(args, { timeout: ASK_TIMEOUT_MS });
      return answerOfRun(run, this.harness, await runner.system?.());
    } catch (error) {
      return temporary(`the reader helper could not be run: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
