// The conversation a person chose for a terminal whose agent does not tell which one it is in. The choice stands only
// while there is no exact evidence: it holds for the process and the title it was made under, and gives way to a session
// the helper names. The memory of the choices is given by the caller, so that every chat pane of a terminal, and one opened
// after another closed, knows them; it holds one small entry per terminal a person chose for.
import { isFields } from "@herdr-ade/agent-kit";
import type { HelperRunners, HelperTarget } from "@herdr-ade/agent-port";
import type { BindableTerminal, Binding, TerminalBinder } from "./bind.ts";

/** A conversation to choose, with what a person knows it by. */
export type Candidate = {
  readonly sessionId: string;
  /** Its title; undefined for one the agent has not named. */
  readonly title: string | undefined;
  /** When it last changed, in milliseconds. */
  readonly updatedAt: number;
  /** The start of what the person last wrote in it; undefined when they wrote nothing yet. */
  readonly asked: string | undefined;
  /** The file it is written to; absent for an agent that keeps them all in the store itself. */
  readonly transcript?: string;
};

/** The conversations of a folder, newest first, or why they are not known. */
export type Candidates =
  | { readonly kind: "listed"; readonly candidates: readonly Candidate[] }
  | { readonly kind: "unknown"; readonly reason: string };

/** How the conversations of one harness are listed. */
export type ChoiceHarness = {
  agent: string;
  /** The helper's command and arguments that list the conversations a store holds of a folder, at most so many. */
  asks(store: string, folder: string, most: number): string[];
  /** Whether a text is the id of one of the harness's sessions. */
  isSession(id: string): boolean;
  /** Whether a path is the file of a session; absent for a harness whose store holds them all. */
  isTranscript?(id: string, path: string): boolean;
  /** The part of a terminal's title that stays while the conversation does; absent when that is all of it. */
  steadyTitle?(title: string): string;
};

/**
 * A choice: the conversation, its transcript, where it is kept, and the process and title it was made under; `among`, the
 * conversations the evidence pointed at then, is told by the first binding after it.
 */
type Choice = {
  sessionId: string;
  transcript: string;
  store: string;
  pid: number | undefined;
  title: string | undefined;
  among?: string | undefined;
};

/** The choices made, by terminal. */
export type ChoiceMemory = Map<string, Choice>;

const LIST_TIMEOUT_MS = 5000;
const MOST_CANDIDATES = 20;

const textOrNone = (value: unknown): value is string | null => value === null || typeof value === "string";

/** The file a row of the list names, as a harness that keeps one per session has to; undefined for a wrong or missing one. */
function transcriptOf(id: string, file: unknown, harness: ChoiceHarness): { transcript?: string } | undefined {
  if (harness.isTranscript === undefined) return {};
  return typeof file === "string" && harness.isTranscript(id, file) ? { transcript: file } : undefined;
}

/** The conversation a line of the helper's list states; undefined for a line of another shape. */
function candidateOf(line: string, harness: ChoiceHarness): Candidate | undefined {
  let row: unknown;
  try {
    row = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (!isFields(row)) return undefined;
  const { id, title, updated, asked, file } = row;
  if (typeof id !== "string" || !harness.isSession(id) || typeof updated !== "number") return undefined;
  if (!textOrNone(title) || !textOrNone(asked)) return undefined;
  const kept = transcriptOf(id, file, harness);
  return kept && { sessionId: id, title: title ?? undefined, updatedAt: updated, asked: asked ?? undefined, ...kept };
}

function candidatesOf(stdout: string, harness: ChoiceHarness): Candidates {
  const lines = stdout.split("\n").filter((line) => line !== "");
  const candidates = lines.flatMap((line) => candidateOf(line, harness) ?? []);
  return candidates.length === lines.length
    ? { kind: "listed", candidates }
    : { kind: "unknown", reason: "the helper's list could not be read" };
}

/** Binds the terminals of a harness as its binder does, and to the conversation a person chose where that one can't tell. */
export class ChoiceBinder {
  private readonly harness: ChoiceHarness;
  private readonly binder: Pick<TerminalBinder, "bindTerminal">;
  private readonly runners: HelperRunners;
  private readonly choices: ChoiceMemory;

  /**
   * @param {ChoiceHarness} harness - How the harness's conversations are listed.
   * @param {Pick<TerminalBinder, "bindTerminal">} binder - What binds its terminals from exact evidence.
   * @param {HelperRunners} runners - The helper runner of each terminal's machine.
   * @param {ChoiceMemory} choices - The choices made, shared by whoever reads the same terminals.
   */
  constructor(
    harness: ChoiceHarness,
    binder: Pick<TerminalBinder, "bindTerminal">,
    runners: HelperRunners,
    choices: ChoiceMemory,
  ) {
    this.harness = harness;
    this.binder = binder;
    this.runners = runners;
    this.choices = choices;
  }

  /**
   * The session of the terminal's agent, or the one chosen for it. A session told from evidence, another process, another
   * title and another set of conversations the evidence points at each end the choice.
   *
   * @param {BindableTerminal} terminal - The terminal, its machine and its foreground process, turn and title.
   * @returns {Promise<Binding>} The binder's answer, or bound to the choice with the store it was `chosenFrom` when the
   *   binder can't tell and names that store; never rejects.
   */
  async bindTerminal(terminal: BindableTerminal): Promise<Binding> {
    const binding = await this.binder.bindTerminal(terminal);
    const choice = this.choices.get(terminal.terminal);
    if (choice === undefined) return binding;
    if (binding.kind === "bound" || !this.isFor(choice, terminal, binding.among)) {
      this.choices.delete(terminal.terminal);
      return binding;
    }
    if (binding.store !== choice.store) return binding;
    choice.among ??= binding.among;
    const { sessionId, transcript, store: chosenFrom } = choice;
    return { kind: "bound", agent: this.harness.agent, sessionId, transcript, chosenFrom };
  }

  private isFor(choice: Choice, terminal: BindableTerminal, among: string | undefined): boolean {
    return (
      choice.pid === terminal.foreground?.pid &&
      choice.title === this.titleOf(terminal) &&
      (choice.among === undefined || among === undefined || choice.among === among)
    );
  }

  private titleOf({ title }: BindableTerminal): string | undefined {
    return title === undefined ? undefined : (this.harness.steadyTitle?.(title) ?? title);
  }

  /**
   * Keeps a person's choice for the terminal, in place of an earlier one.
   *
   * @param {BindableTerminal} terminal - The terminal as it was when the choice was offered.
   * @param {string} store - Where the conversation is kept, as the binding that can't tell named it.
   * @param {Pick<Candidate, "sessionId" | "transcript">} chosen - The conversation, as the list gave it.
   */
  choose(
    terminal: BindableTerminal,
    store: string,
    { sessionId, transcript = store }: Pick<Candidate, "sessionId" | "transcript">,
  ): void {
    const [pid, title] = [terminal.foreground?.pid, this.titleOf(terminal)];
    this.choices.set(terminal.terminal, { sessionId, transcript, store, pid, title });
  }

  /**
   * The conversations of a folder a person can choose from, asked of the helper on the terminal's machine.
   *
   * @param {HelperTarget} target - The terminal and its machine.
   * @param {string} store - Where the conversations are kept.
   * @param {string} folder - The folder the terminal's agent works in.
   * @returns {Promise<Candidates>} The 20 newest, or why they are not known; never rejects.
   */
  async list(target: HelperTarget, store: string, folder: string): Promise<Candidates> {
    const { terminal, machine, local } = target;
    try {
      const runner = this.runners.runnerFor({ terminal, machine, local });
      const run = await runner.run(this.harness.asks(store, folder, MOST_CANDIDATES), { timeout: LIST_TIMEOUT_MS });
      if (run.kind !== "ran") return { kind: "unknown", reason: run.message };
      if (run.code === 0) return candidatesOf(run.stdout, this.harness);
      return { kind: "unknown", reason: run.stderr.trim() || `the reader helper exited with code ${run.code}` };
    } catch (error) {
      return { kind: "unknown", reason: error instanceof Error ? error.message : String(error) };
    }
  }
}
