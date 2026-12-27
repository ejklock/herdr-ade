// The session of the terminal the chat shows: it finds out which conversation the terminal's agent is in, follows that
// conversation's transcript while the chat shows the terminal, and reports what the chat should draw. It names no agent:
// the adapter for the terminal's program supplies the binder, the follower and the conversation. It imports nothing
// from Herdr, so everything outside the process (`hc`, the helper, the clock) is a fake in its tests.
import {
  describeTerminal,
  hasLeft,
  type BindableTerminal,
  type Binding,
  type Described,
  type HcRun,
} from "#bind/bind.ts";
import type { Candidate, Candidates } from "#bind/choice.ts";
import type { Clock, EarlierAnswer, NextAnswer, OpenAnswer, TranscriptFollower } from "#follow/follow.ts";
import type { CommandsTarget } from "@herdr-ade/agent-claude-code";
import { UNSUPPORTED_MESSAGE } from "#helper/runner.ts";
import {
  type CommandsAnswer,
  type ConversationSource,
  type Exec,
  type FilesAnswer,
  type FollowLine,
  type Foreground,
  type HelperTarget,
  type SubAgent,
  type Turn,
  subAgentsOf,
} from "@herdr-ade/agent-port";
import { ChoiceList, type Choosing } from "./choosing.ts";
import type { ImageSource } from "./images.ts";
import { listFolderFiles } from "./folder-files.ts";
import { SubAgentWatch, type SubAgentLive, type SubAgentSource } from "./subagents.ts";

/** How a person chooses the conversation of a terminal whose agent does not tell it. */
export type ConversationChoice = {
  /** The conversations of a folder in the store a can't-tell binding names; never rejects. */
  list(target: HelperTarget, store: string, folder: string): Promise<Candidates>;
  /** Keeps the one chosen for the terminal as it was described, which `bind` then answers. */
  choose(terminal: BindableTerminal, store: string, chosen: Candidate): void;
};

/** What the session needs from the agent in a terminal: its binder, its follower and its conversation. */
export type SessionAdapter = {
  newConversation(): ConversationSource;
  /** Which session and transcript the terminal's agent is in; never rejects. */
  bind(terminal: BindableTerminal): Promise<Binding>;
  /** Drops what is kept of a terminal: one that closed, or one whose kept binding a send that did not land doubts. */
  forget(terminal: string): void;
  follow(target: HelperTarget, transcript: string, sessionId: string): TranscriptFollower;
  /** The agent's commands, asked of the agent on its machine in its folder; never rejects. */
  commands(target: CommandsTarget): Promise<CommandsAnswer>;
  /** Where the agent keeps its sub-agents' transcripts and how to read them; absent for an agent the chat shows none of. */
  subAgents?: SubAgentSource;
  /** Absent for an agent whose conversations the chat cannot list. */
  choice?: ConversationChoice;
};

/** What the session reaches outside the process through. */
export type SessionDeps = {
  /** Runs `hc` with the arguments; may reject when it cannot run. */
  hc: HcRun;
  /** The adapter for the program Herdr names by its key; undefined for a program the chat cannot read. */
  adapterFor(programKey: string): SessionAdapter | undefined;
  /** Herdr's `exec`, which lists the shown terminal's folder on its machine. */
  exec: Exec;
  clock: Clock;
  /** Called each time Herdr told the folder the shown terminal's agent works in, whether or not it moved; must not throw. */
  worksIn(terminal: string, folder: string): void;
  /** Called when what `state()` says changed because of something that finished; never from `observe` itself. */
  changed(): void;
};

/**
 * The terminal the chat shows: where its helper runs, the program Herdr detects in it and how many turns it has finished.
 * `title` is there only for a program whose session is told from the title it gives its terminal, so that no other
 * program's title, which can change many times a second, makes the session look again.
 */
export type ShownTerminal = {
  terminal: string;
  machine: string | null;
  local: boolean;
  programKey: string;
  turn: number;
  title?: string;
};

/** What a frame sees: the terminal shown, if any, and the addresses of every terminal that exists. */
export type Observation = { shown: ShownTerminal | undefined; open: ReadonlySet<string> };

/** Whether earlier turns can be asked for: not yet loaded, askable, being asked, or the beginning is shown. */
export type EarlierState = "none" | "available" | "loading" | "beginning";

/**
 * What the chat draws. The states without a conversation carry the headline and the hint to show. `notice` is a line
 * to show under a conversation that is on screen, when its following has trouble or has stopped.
 */
export type SessionState =
  | { kind: "no-conversation" }
  | { kind: "finding" }
  | { kind: "cant-tell"; text: string; hint: string }
  | { kind: "unsupported"; text: string; hint: string }
  | { kind: "failed"; text: string; hint: string }
  | { kind: "stopped"; text: string; hint: string }
  | Choosing
  | {
      kind: "conversation";
      /** Where the conversation's images lie; the same object for as long as the session is, another for another session. */
      source: ImageSource;
      turns: readonly Turn[];
      epoch: number;
      earlier: EarlierState;
      notice: string | undefined;
      /** What to say under "no messages yet" while the agent told no conversation; absent when it is known to have none. */
      emptyHint?: string;
      /** The permission mode to show on the status line; undefined while the agent has said none and in its ordinary mode. */
      permissionLabel: string | undefined;
      /** What the agent expects in front of a message to run it as a shell command. */
      shellPrefix: string;
      /**
       * The time the binder asked for the reading that started the following of this session; a later reading of the same
       * session leaves it as it is. Absent when the binder tells none.
       */
      askedAt?: number;
      /**
       * Whether a person chose the conversation, since the agent does not tell it, or can choose one in place of this empty
       * one; absent for a conversation told from evidence.
       */
      choice?: "made" | "offered";
    };

/** The first wait after a failed call, doubled with each failure in a row, as the follower's own backoff does. */
const BACKOFF_START_MS = 250;
const BACKOFF_MAX_MS = 10_000;

/** The least time an idle wait takes, so a follower that answers idle at once cannot make a busy loop. */
const IDLE_FLOOR_MS = 100;

/** A failure that passes is not shown; one that has lasted this long is. */
const FAILURE_SHOWN_AFTER_MS = 3_000;

/** How long a terminal the binder could not place waits before it is asked again. */
const REBIND_AFTER_MS = 10_000;

/** The same wait while a message was sent that no conversation shows yet: the agent may name its conversation any moment. */
const REBIND_AFTER_A_SEND_MS = 2_000;

/**
 * How long after a new title that named the same session the binder is asked once more. Grok 1.0.116 clears the title at
 * `/new` and writes the new session to its log up to a second later, as it writes the log once a second.
 */
const SETTLED_AFTER_MS = 2_000;

/**
 * How long the shown terminal goes without being asked about on one turn. Herdr counts a turn only when one ends, and
 * the agent can move to another session within a turn (`/resume`, a fork, `/clear` while a background command keeps
 * it working); asking again this often finds the new session's transcript.
 */
const RECHECK_AFTER_MS = 30_000;

/**
 * How long a sent message may stay out of the conversation before the shown terminal is asked about again, once: a
 * message that does not land likely went to a session the chat no longer follows.
 */
const UNSEEN_SEND_AFTER_MS = 3_000;

const CHOOSING_COMES_LATER = "Choosing a conversation by hand comes later.";
const CANT_TELL_HEADLINE = "Can't tell which conversation this is";
const NO_CONVERSATION_HEADLINE = "No conversation to show";

type ConversationState = Extract<SessionState, { kind: "conversation" }>;

/** The text as a sentence: its first letter capital and a full stop at its end. */
const sentence = (text: string): string => {
  const trimmed = text.trim();
  const whole = trimmed.endsWith(".") ? trimmed : `${trimmed}.`;
  return whole.charAt(0).toUpperCase() + whole.slice(1);
};

/** How long the follower has been failing: the calls in a row and when the first of them was made. */
type Trouble = { failures: number; since: number | undefined };

const backoffAfter = (failures: number): number =>
  Math.min(BACKOFF_START_MS * 2 ** Math.max(0, failures - 1), BACKOFF_MAX_MS);

/** Where an agent works: the machine to run on (null for this computer), its folder there and its foreground process; or why that is not known. */
type Place =
  | { kind: "at"; on: string | null; folder: string; foreground: Foreground }
  | { kind: "nowhere"; reason: string };

/** Where the shown terminal's agent works, from what `hc get` last said about it. */
function placeOf(shown: ShownTerminal, described: { foreground: Foreground } | undefined): Place {
  if (described === undefined) return { kind: "nowhere", reason: "the terminal is not described yet" };
  const folder = described.foreground?.cwd;
  if (typeof folder !== "string" || folder === "")
    return { kind: "nowhere", reason: "the terminal's folder is not known" };
  return { kind: "at", on: shown.local ? null : shown.machine, folder, foreground: described.foreground };
}

/** What the binder is asked about: the shown terminal with what `hc get` last said about it. */
const bindableOf = (
  { terminal, machine, local }: ShownTerminal,
  { foreground, turn, title }: Pick<BindableTerminal, "foreground" | "turn" | "title">,
): BindableTerminal => ({
  terminal,
  machine,
  local,
  foreground,
  turn,
  ...(title === undefined ? {} : { title }),
});

/** What one call of the follower came to, in one shape: the lines (`reset` for the first read and a reset), idle, or a stop. */
type Heard = NextAnswer;

const heardOpen = (answer: OpenAnswer): Heard =>
  answer.kind === "lines" ? { kind: "lines", lines: answer.lines, reset: true } : answer;

/**
 * The conversation of one terminal at a time: `observe` it after a draw whenever what the chat sees changed, and draw `state()`.
 *
 * The session asks `hc get` for the terminal when it is first shown, when its turn or its title changes, and at its next `observe` once 30 s have passed on one turn, however often
 * `observe` is called, binds it, opens one follower on the transcript the binding names and feeds the follower's
 * answers to the conversation. Everything it starts ends when the chat hides, another terminal is shown or the
 * terminal closes. `commands` and `files` tell the composer's menu what the agent offers, and `folder` tells the card
 * where the agent works, all from the same description; only `files` of a terminal whose program has no adapter asks
 * `hc get`, for the folder, when it is called.
 */
export class ChatSession {
  private readonly deps: SessionDeps;
  /** The terminals the binder was asked about, with the adapter that was asked, so a closed one is forgotten there. */
  private readonly asked = new Map<string, SessionAdapter>();
  /** Counts every drop of the shown terminal's state: what an earlier ask finds after one is told to stop. */
  private generation = 0;
  private refreshes = 0;
  private epochs = 0;
  private shown: ShownTerminal | undefined;
  private adapter: SessionAdapter | undefined;
  private refreshedTurn: number | undefined;
  private refreshedTitle: string | undefined;
  /** When the terminal was last asked about, by the session's clock. */
  private refreshedAt = 0;
  /** When the newest message the conversation does not show yet was sent; undefined while it shows every one. */
  private unseenSince: number | undefined;
  private described: Omit<Extract<Described, { kind: "described" }>, "kind"> | undefined;
  /** The title the terminal had when the binding that what is shown comes from was asked for. */
  private toldTitle: string | undefined;
  private sessionId: string | undefined;
  /** The transcript the terminal's binding names, which tells the agent's config root. */
  private transcript: string | undefined;
  private follower: TranscriptFollower | undefined;
  private conversation: ConversationSource | undefined;
  private source: ImageSource | undefined;
  /** The time the binder asked for the reading that started the following of the session. */
  private askedAt: number | undefined;
  private loaded = false;
  /** What is shown for an agent that has no conversation yet: one with no turns, until its first one is read. */
  private empty: ConversationState | undefined;
  private problem: Extract<SessionState, { text: string }> | undefined;
  /** Where a person can choose the terminal's conversation from; undefined while its agent tells it or none can be listed. */
  private store: string | undefined;
  /** Whether what is followed is what a person chose. */
  private chosen = false;
  private readonly choices = new ChoiceList();
  private notice: string | undefined;
  private earlier: EarlierState = "none";
  private earlierFailures = 0;
  private earlierNotBefore = 0;
  private finding = false;
  /** The watch over the followed conversation's sub-agents, and the turns it was last given. */
  private watch: SubAgentWatch | undefined;
  private watchedTurns: readonly Turn[] | undefined;

  /** @param {SessionDeps} deps - `hc`, the adapter of each program, the clock and the function that says the state changed. */
  constructor(deps: SessionDeps) {
    this.deps = deps;
  }

  /**
   * Tells the session which terminal the chat shows. Idempotent: the chat calls it after a draw, whenever what it sees changed.
   * A terminal that is not the one shown before, or whose program changed, replaces the earlier one and ends its
   * follower; a terminal whose turn or title differs from the last one asked about, that was last asked about 30 seconds ago or more, or that holds a message sent 3 seconds ago or more that the conversation does not show yet (once per send, past the kept binding), is asked about again at that call. It never
   * calls `changed`, but it starts host calls, so it is never called while drawing.
   *
   * @param {Observation} observation - The terminal shown, if any, and the address of every terminal that exists.
   */
  observe(observation: Observation): void {
    this.forgetClosed(observation.open);
    const next = observation.shown;
    if (next === undefined) {
      this.detach();
      return;
    }
    if (
      this.shown !== undefined &&
      (this.shown.terminal !== next.terminal || this.shown.programKey !== next.programKey)
    )
      this.detach();
    if (this.shown === undefined) {
      this.adapter = this.deps.adapterFor(next.programKey);
      this.finding = this.adapter !== undefined;
    }
    this.shown = next;
    const now = this.deps.clock.now();
    if (this.adapter !== undefined && (this.moved(next) || this.due(now))) {
      // The binder keeps a session for 20 s; a send that did not land asks the helper itself.
      if (this.unseenSendDue(now)) this.adapter.forget(next.terminal);
      this.refreshedTurn = next.turn;
      this.refreshedTitle = next.title;
      this.refreshedAt = now;
      void this.refresh();
    }
  }

  /** Whether the shown terminal's turn or title is another one than when it was last asked about. */
  private moved({ turn, title }: ShownTerminal): boolean {
    return this.refreshedTurn !== turn || this.refreshedTitle !== title;
  }

  /**
   * The key of the period in which the shown terminal is due to be asked about again: 30 s have passed on one turn since it
   * last was, or 3 s since a send the conversation does not show yet. The key is the time of that last ask, so it stays the
   * same while one period lasts and each ask gives the next period a greater one. A due period withdrawn without an ask, by
   * `awaitSent` with no send or with a newer one, keeps its key when it comes due again, since the time of the last ask did
   * not move. The chat tells the session again after a draw that reads a new key, so its `observe` asks even while nothing
   * else redraws it.
   *
   * @returns {number | undefined} The key, which may be 0; undefined while the next `observe` would not ask Herdr about the
   *   terminal again.
   */
  recheckDue(): number | undefined {
    const due = this.adapter !== undefined && this.shown !== undefined && this.due(this.deps.clock.now());
    return due ? this.refreshedAt : undefined;
  }

  /**
   * Tells the session when the messages the conversation does not show yet were sent, so it asks about the terminal
   * again 3 s after the newest of them, once: each later send asks again.
   *
   * @param {readonly number[]} sentAt - Each such send, by the session's clock; empty while the conversation shows every message sent.
   */
  awaitSent(sentAt: readonly number[]): void {
    this.unseenSince = sentAt.length === 0 ? undefined : Math.max(...sentAt);
  }

  /**
   * Whether the terminal is due to be asked about again: 30 s since it last was, or 3 s after a send the conversation
   * does not show yet when it was not asked since then.
   *
   * @param {number} now - The time now, by the session's clock.
   * @returns {boolean} True when it is due.
   */
  private due(now: number): boolean {
    return now - this.refreshedAt >= RECHECK_AFTER_MS || this.unseenSendDue(now);
  }

  /**
   * Whether 3 s passed since a send the conversation does not show yet, and the terminal was not asked about since then.
   *
   * @param {number} now - The time now, by the session's clock.
   * @returns {boolean} True when that send calls for asking again.
   */
  private unseenSendDue(now: number): boolean {
    const sent = this.unseenSince;
    return sent !== undefined && now - sent >= UNSEEN_SEND_AFTER_MS && this.refreshedAt < sent + UNSEEN_SEND_AFTER_MS;
  }

  /** Ends everything the session started, as when the chat pane closes; the next `observe` starts over. */
  hide(): void {
    this.detach();
  }

  /**
   * Asks for the turns before the earliest one shown. Ignored until the conversation is loaded, while an ask runs,
   * after the beginning is shown, and within the backoff that follows a failed ask.
   */
  loadEarlier(): void {
    const follower = this.follower;
    const conversation = this.conversation;
    if (
      follower === undefined ||
      conversation === undefined ||
      this.earlier !== "available" ||
      this.deps.clock.now() < this.earlierNotBefore
    )
      return;
    this.earlier = "loading";
    void this.pageBack(this.generation, follower, conversation);
    this.deps.changed();
  }

  /**
   * Asks the shown terminal's agent for its commands, through the terminal's adapter, on the agent's machine and in the
   * folder `hc get` last said it works in. Runs nothing, and says why, when no terminal is shown, its program has no
   * adapter, `hc get` has not answered about it yet or names no folder for it. Never rejects and never calls `changed`.
   *
   * @returns {Promise<CommandsAnswer>} The commands, or the reason they are not known.
   */
  async commands(): Promise<CommandsAnswer> {
    const { shown, adapter, described } = this;
    if (shown === undefined) return { kind: "unknown", reason: "no terminal is shown" };
    if (adapter === undefined) return { kind: "unknown", reason: "this terminal's program has no commands to list" };
    const place = placeOf(shown, described);
    if (place.kind === "nowhere") return { kind: "unknown", reason: place.reason };
    const transcript = this.transcript;
    try {
      return await adapter.commands({
        on: place.on,
        folder: place.folder,
        foreground: place.foreground,
        ...(transcript === undefined ? {} : { transcript }),
      });
    } catch (error) {
      return { kind: "unknown", reason: error instanceof Error ? error.message : String(error) };
    }
  }

  /**
   * Lists the files of the folder the shown terminal works in, on its machine. The folder is the one `hc get` last said;
   * for a program with no adapter, which is never asked about otherwise, `hc get` is asked now. Runs nothing, and says
   * why, when no terminal is shown, `hc get` has not answered about it yet or names no folder for it. Never rejects and
   * never calls `changed`.
   *
   * @returns {Promise<FilesAnswer>} The paths, or the reason they are not known.
   */
  async files(): Promise<FilesAnswer> {
    const shown = this.shown;
    if (shown === undefined) return { kind: "unknown", reason: "no terminal is shown" };
    let described = this.described;
    if (this.adapter === undefined) {
      const answer = await this.describe(shown);
      if (answer.kind === "failed")
        return { kind: "unknown", reason: `hc get ${shown.terminal} failed: ${answer.reason}` };
      described = answer;
    }
    const place = placeOf(shown, described);
    if (place.kind === "nowhere") return { kind: "unknown", reason: place.reason };
    return listFolderFiles(this.deps.exec, { on: place.on, folder: place.folder });
  }

  /**
   * The folder the shown terminal's agent works in, as `hc get` last said it.
   *
   * @returns {string | undefined} The folder's path; undefined when no terminal is shown, it is not described yet or
   *   the description names no folder.
   */
  folder(): string | undefined {
    const folder = this.described?.foreground?.cwd;
    return typeof folder === "string" && folder !== "" ? folder : undefined;
  }

  /**
   * The sub-agents the conversation started, in the order it started them, as its transcript says them.
   *
   * @returns {readonly SubAgent[]} None while no conversation is loaded.
   */
  subAgents(): readonly SubAgent[] {
    const conversation = this.conversation;
    return this.loaded && conversation !== undefined ? subAgentsOf(conversation.turns()) : [];
  }

  /**
   * @param {string} callId - The id of the call that started the sub-agent.
   * @returns {SubAgentLive | undefined} What the sub-agent did so far, from its own transcript; undefined while it was
   *   never read, and for an agent the chat shows no sub-agents of.
   */
  subAgentLive(callId: string): SubAgentLive | undefined {
    return this.watch?.live(callId);
  }

  /**
   * The sub-agent the person looks at in full, which is followed whatever its state; undefined when they went back to
   * the conversation. A conversation followed anew starts with none open.
   *
   * @param {string | undefined} callId - The id of the call that started it.
   */
  openSubAgent(callId: string | undefined): void {
    this.watch?.open(callId);
  }

  /**
   * Shows the conversations the person can choose from, over a conversation they chose or an empty one. Does nothing where
   * the agent tells its conversation.
   */
  openChoice(): void {
    if (this.store === undefined) return;
    this.choices.open();
    void this.readChoices();
  }

  /** Goes back from a list the person opened to what it was opened over; one they have to choose from stays. */
  closeChoice(): void {
    if (this.choices.state()?.back === true) this.choices.close();
  }

  /**
   * Follows the conversation the person chose, for as long as the terminal's agent does not tell another. Does nothing for
   * one the list on screen does not hold.
   *
   * @param {string} sessionId - The conversation's session.
   */
  choose(sessionId: string): void {
    const { shown, described, adapter, store } = this;
    if (shown === undefined || described === undefined || adapter?.choice === undefined || store === undefined) return;
    const chosen = this.choices.held(sessionId);
    if (chosen === undefined) return;
    this.choices.close();
    adapter.choice.choose(bindableOf(shown, described), store, chosen);
    if (sessionId !== this.sessionId) {
      this.unfollow();
      this.finding = true;
    }
    void this.refresh();
  }

  /** Reads the conversations the open list holds, and says so when they are not the ones it held. */
  private async readChoices(): Promise<boolean> {
    const { shown, adapter, store } = this;
    if (shown === undefined || adapter?.choice === undefined || store === undefined) return false;
    const { terminal, machine, local } = shown;
    const folder = this.folder();
    const asked: Promise<Candidates> =
      folder === undefined
        ? Promise.resolve({ kind: "unknown", reason: "the terminal's folder is not known" })
        : adapter.choice.list({ terminal, machine, local }, store, folder);
    const changed = await this.choices.read(asked, sentence);
    if (changed) this.deps.changed();
    return changed;
  }

  /** @returns {SessionState} What the chat draws now. */
  state(): SessionState {
    const { conversation, source } = this;
    const choosing = this.choices.state();
    if (choosing !== undefined) return choosing;
    if (this.loaded && conversation !== undefined && source !== undefined) {
      return {
        kind: "conversation",
        source,
        turns: conversation.turns(),
        epoch: this.epochs,
        earlier: this.earlier,
        notice: this.notice,
        permissionLabel: conversation.permissionLabel(),
        shellPrefix: conversation.shellPrefix,
        ...(this.askedAt === undefined ? {} : { askedAt: this.askedAt }),
        ...(this.chosen ? { choice: "made" } : {}),
      };
    }
    if (this.empty !== undefined) return this.empty;
    if (this.problem !== undefined) return this.problem;
    return this.finding ? { kind: "finding" } : { kind: "no-conversation" };
  }

  private forgetClosed(open: ReadonlySet<string>): void {
    for (const [terminal, adapter] of this.asked) {
      if (open.has(terminal)) continue;
      this.asked.delete(terminal);
      adapter.forget(terminal);
    }
  }

  /** Drops everything of the shown terminal: its follower is closed and every ask still running is told it is stale. */
  private detach(): void {
    this.generation += 1;
    this.unfollow();
    this.shown = undefined;
    this.adapter = undefined;
    this.refreshedTurn = undefined;
    this.refreshedTitle = undefined;
    this.described = undefined;
    this.toldTitle = undefined;
    this.finding = false;
  }

  /** Drops what is shown of the conversation and ends its following; the terminal stays the one shown. */
  private unfollow(): void {
    this.follower?.close();
    this.closeWatch();
    this.sessionId = undefined;
    this.transcript = undefined;
    this.follower = undefined;
    this.conversation = undefined;
    this.source = undefined;
    this.askedAt = undefined;
    this.loaded = false;
    this.empty = undefined;
    this.problem = undefined;
    this.store = undefined;
    this.chosen = false;
    this.choices.close();
    this.notice = undefined;
    this.earlier = "none";
    this.earlierFailures = 0;
    this.earlierNotBefore = 0;
  }

  /** Asks Herdr about the terminal and binds it. */
  private async refresh(): Promise<void> {
    const generation = this.generation;
    const refresh = (this.refreshes += 1);
    const shown = this.shown;
    if (shown === undefined) return;
    const answer = await this.describe(shown);
    if (this.isStale(generation, refresh)) return;
    if (answer.kind === "failed") {
      this.cantTell(`hc get ${shown.terminal} failed: ${answer.reason}`);
      void this.askAgainLater(generation, refresh, () => this.refresh());
      return;
    }
    this.described = answer;
    const folder = this.folder();
    if (folder !== undefined) this.deps.worksIn(shown.terminal, folder);
    await this.bind(generation, refresh);
  }

  /** Whether the shown terminal was dropped or asked about anew since an ask began. */
  private isStale(generation: number, refresh: number): boolean {
    return generation !== this.generation || refresh !== this.refreshes;
  }

  /** Binds the terminal with what Herdr last said about it. */
  private async bind(generation: number, refresh: number): Promise<void> {
    const { shown, adapter, described } = this;
    if (shown === undefined || adapter === undefined || described === undefined) return;
    this.asked.set(shown.terminal, adapter);
    const binding = await this.binding(adapter, bindableOf(shown, described));
    if (this.isStale(generation, refresh)) return;
    const early = this.retitle(shown, described, binding);
    if (early) void this.askWhenSettled(generation, refresh);
    if (binding.kind === "bound") {
      this.markChosen(binding);
      this.follow(adapter, shown, binding);
      return;
    }
    if (this.loaded && this.unseenSince === undefined) return;
    this.showUnbound(adapter, shown, binding);
    void this.askAgainLater(generation, refresh, () => {
      // The binder answers from its memory for longer than the wait that follows a send.
      if (this.unseenSince !== undefined) adapter.forget(shown.terminal);
      return this.bind(generation, refresh);
    });
  }

  /**
   * Holds the title a binding was told from, for a program bound by its title. Another title is another conversation, or none, so what the one before
   * showed is dropped when the binding does not say which one it is. So is one the agent is known to have left, as when it
   * is told to be in another one, with no message yet.
   *
   * @returns {boolean} Whether the title is another one and the session the same: the agent may not have told its new one yet.
   */
  private retitle(shown: ShownTerminal, described: { title?: string }, binding: Binding): boolean {
    const title = shown.title === undefined ? undefined : described.title;
    const { sessionId } = this;
    const moved = title !== this.toldTitle;
    this.toldTitle = title;
    if (sessionId !== undefined && binding.sessionId === sessionId) return moved;
    const elsewhere = shown.title !== undefined && binding.sessionId !== undefined;
    const left = sessionId !== undefined && (elsewhere || hasLeft(binding, sessionId));
    if (binding.kind !== "bound" && (left || moved)) this.unfollow();
    return false;
  }

  /** Asks the binder itself once more, past what it keeps, unless the terminal was dropped or asked about anew meanwhile. */
  private async askWhenSettled(generation: number, refresh: number): Promise<void> {
    await this.deps.clock.sleep(SETTLED_AFTER_MS);
    if (this.isStale(generation, refresh)) return;
    if (this.shown !== undefined) this.adapter?.forget(this.shown.terminal);
    await this.bind(generation, refresh);
  }

  /** Takes whether a person chose the conversation bound: one the agent tells ends the choice, and its list. */
  private markChosen(binding: Extract<Binding, { kind: "bound" }>): void {
    const chosen = binding.chosenFrom !== undefined;
    const changed = chosen !== this.chosen;
    this.chosen = chosen;
    this.store = binding.chosenFrom;
    if (!chosen) this.choices.close();
    if (changed) this.deps.changed();
  }

  /**
   * Shows an agent that has no conversation yet as an empty one, so its first message can be written, or says why it
   * cannot tell, with the conversations to choose from where they can be listed. A conversation on screen, read or empty,
   * stays.
   */
  private showUnbound(
    adapter: SessionAdapter,
    shown: ShownTerminal,
    { reason, sessionId, mayBeEmpty, store }: Extract<Binding, { kind: "cant-tell" }>,
  ): void {
    if (this.loaded || this.empty !== undefined) return;
    this.store = adapter.choice === undefined ? undefined : store;
    if (sessionId === undefined && mayBeEmpty !== true) {
      void this.offerChoices(reason);
      return;
    }
    const conversation = adapter.newConversation();
    this.epochs += 1;
    this.empty = {
      kind: "conversation",
      source: { target: { terminal: shown.terminal, machine: shown.machine, local: shown.local }, transcript: "" },
      turns: conversation.turns(),
      epoch: this.epochs,
      earlier: "beginning",
      notice: undefined,
      ...(sessionId === undefined ? { emptyHint: sentence(reason) } : {}),
      ...(this.store === undefined ? {} : { choice: "offered" }),
      permissionLabel: conversation.permissionLabel(),
      shellPrefix: conversation.shellPrefix,
    };
    this.deps.changed();
  }

  /** Says why the conversation is not known, and has the person choose it where there is anything to choose from. */
  private async offerChoices(reason: string): Promise<void> {
    if (this.store === undefined) {
      this.cantTell(reason);
      return;
    }
    this.choices.open(sentence(reason));
    this.cantTell(reason, this.choices.nothing() ?? "");
    const changed = await this.readChoices();
    const nothing = this.choices.nothing();
    if (changed && nothing !== undefined) this.cantTell(reason, nothing);
  }

  private cantTell(reason: string, next = CHOOSING_COMES_LATER): void {
    this.problem = { kind: "cant-tell", text: CANT_TELL_HEADLINE, hint: `${sentence(reason)} ${next}`.trim() };
    this.deps.changed();
  }

  /** Runs `again` after the wait, unless the shown terminal was dropped or asked about anew meanwhile. */
  private async askAgainLater(generation: number, refresh: number, again: () => Promise<void>): Promise<void> {
    await this.deps.clock.sleep(this.unseenSince === undefined ? REBIND_AFTER_MS : REBIND_AFTER_A_SEND_MS);
    if (!this.isStale(generation, refresh)) await again();
  }

  private describe(shown: ShownTerminal): Promise<Described> {
    return describeTerminal(this.deps.hc, shown.terminal, shown.turn);
  }

  private async binding(adapter: SessionAdapter, terminal: BindableTerminal): Promise<Binding> {
    try {
      return await adapter.bind(terminal);
    } catch (error) {
      return {
        kind: "cant-tell",
        reason: `the binder failed: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }

  /** Follows the bound transcript: the same session keeps its follower, a new one closes the old and starts anew. */
  private follow(adapter: SessionAdapter, shown: ShownTerminal, binding: Extract<Binding, { kind: "bound" }>): void {
    if (binding.sessionId === this.sessionId && this.follower !== undefined) return;
    this.follower?.close();
    this.closeWatch();
    const target = { terminal: shown.terminal, machine: shown.machine, local: shown.local };
    const follower = adapter.follow(target, binding.transcript, binding.sessionId);
    if (adapter.subAgents !== undefined) {
      this.watch = new SubAgentWatch({
        source: adapter.subAgents,
        target,
        transcript: binding.transcript,
        clock: this.deps.clock,
        changed: () => this.deps.changed(),
      });
    }
    this.follower = follower;
    this.source = { target, transcript: binding.transcript };
    this.sessionId = binding.sessionId;
    this.transcript = binding.transcript;
    this.askedAt = binding.askedAt;
    this.conversation = adapter.newConversation();
    this.loaded = false;
    this.problem = undefined;
    this.notice = undefined;
    this.earlier = "none";
    this.earlierFailures = 0;
    this.earlierNotBefore = 0;
    this.finding = true;
    this.epochs += 1;
    this.deps.changed();
    this.run(follower).catch((error: unknown) => this.giveUp(follower, error));
  }

  /**
   * Ends the following with a notice when something inside its loop threw, so the chat does not freeze on its last
   * state; a throw that comes after another conversation took over shows nothing.
   */
  private giveUp(follower: TranscriptFollower, error: unknown): void {
    if (this.follower !== follower) return;
    try {
      this.stop(`reading it failed: ${error instanceof Error ? error.message : String(error)}`);
    } catch {
      // The notice is set before the view is told; a view that throws when told has nothing left to be told.
    }
  }

  /** Reads the transcript's first window, then waits for what the agent writes, for as long as `follower` is the one followed. */
  private async run(follower: TranscriptFollower): Promise<void> {
    const trouble: Trouble = { failures: 0, since: undefined };
    for (let first = true; this.follower === follower; first = false) {
      const startedAt = this.deps.clock.now();
      const heard = await this.listen(follower, first);
      const pause = this.follower === follower ? this.react(heard, startedAt, trouble) : undefined;
      if (pause === undefined) return;
      if (pause > 0) await this.deps.clock.sleep(pause);
    }
  }

  /** One call of the follower: the first window the first time, then what the agent writes. */
  private async listen(follower: TranscriptFollower, first: boolean): Promise<Heard> {
    return first ? heardOpen(await this.guarded(() => follower.open())) : this.guarded(() => follower.next());
  }

  /**
   * Takes what the follower answered: lines go to the conversation, idle and failed answers wait before the next call.
   *
   * @returns {number | undefined} The wait before the next call in milliseconds; undefined when the follower will answer no more.
   */
  private react(heard: Heard, startedAt: number, trouble: Trouble): number | undefined {
    switch (heard.kind) {
      case "lines":
        trouble.failures = 0;
        trouble.since = undefined;
        this.take(heard.lines, heard.reset);
        return 0;
      case "idle":
        return this.pace(startedAt, IDLE_FLOOR_MS);
      case "failed":
      case "unsupported":
        trouble.failures += 1;
        trouble.since ??= this.deps.clock.now();
        this.showTrouble(
          heard.kind === "unsupported" ? undefined : heard.message,
          this.deps.clock.now() - trouble.since,
        );
        return this.pace(startedAt, backoffAfter(trouble.failures));
      case "refused":
        this.stop(heard.reason);
        return undefined;
      case "closed":
        this.stop("the reader closed it");
        return undefined;
    }
  }

  /** Calls the follower, and takes a call that throws, which it should not, for a failed one. */
  private async guarded<T>(call: () => Promise<T>): Promise<T | { kind: "failed"; message: string }> {
    try {
      return await call();
    } catch (error) {
      return { kind: "failed", message: error instanceof Error ? error.message : String(error) };
    }
  }

  /** How long until `minimum` has passed since `startedAt`, in milliseconds; none when the call itself took that long. */
  private pace(startedAt: number, minimum: number): number {
    return Math.max(0, minimum - (this.deps.clock.now() - startedAt));
  }

  private take(lines: readonly FollowLine[], reset: boolean): void {
    const conversation = this.conversation;
    if (conversation === undefined) return;
    if (reset) {
      conversation.reset(lines);
      this.earlier = "available";
      this.earlierFailures = 0;
      this.earlierNotBefore = 0;
      this.epochs += 1;
    } else {
      conversation.append(lines);
    }
    this.loaded = true;
    this.empty = undefined;
    this.finding = false;
    this.problem = undefined;
    this.notice = undefined;
    this.feedWatch(conversation);
    this.deps.changed();
  }

  /** Gives the watch the conversation's sub-agents when its turns changed. */
  private feedWatch(conversation: ConversationSource): void {
    const watch = this.watch;
    if (watch === undefined) return;
    const turns = conversation.turns();
    if (turns === this.watchedTurns) return;
    this.watchedTurns = turns;
    watch.update(subAgentsOf(turns));
  }

  /** Ends the watch over the sub-agents of the conversation that is no longer followed. */
  private closeWatch(): void {
    this.watch?.close();
    this.watch = undefined;
    this.watchedTurns = undefined;
  }

  /**
   * Shows what is wrong with the following once it is worth showing: a machine with no helper binary at once, any
   * other failure after it has lasted. Under a loaded conversation that is a line, otherwise it takes the chat's place.
   *
   * @param {string | undefined} message - The failure's message; undefined when the machine has no helper binary.
   * @param {number} lasted - How long the calls have been failing, in milliseconds.
   */
  private showTrouble(message: string | undefined, lasted: number): void {
    if (message !== undefined && lasted < FAILURE_SHOWN_AFTER_MS) return;
    if (this.loaded) {
      this.notice =
        message === undefined
          ? sentence(UNSUPPORTED_MESSAGE)
          : `Can't reach the conversation: ${message}. Trying again.`;
      this.deps.changed();
      return;
    }
    this.empty = undefined;
    if (message === undefined) {
      this.problem = { kind: "unsupported", text: NO_CONVERSATION_HEADLINE, hint: UNSUPPORTED_MESSAGE };
    } else {
      this.problem = { kind: "failed", text: "The conversation could not be read", hint: `${message}. Trying again.` };
    }
    this.deps.changed();
  }

  /** The follower will answer the same way for ever: stops asking it, and keeps showing what was read. */
  private stop(reason: string): void {
    this.earlier = "beginning";
    if (this.loaded) {
      this.notice = `Can't follow the conversation any more: ${reason}.`;
    } else {
      this.empty = undefined;
      this.problem = { kind: "stopped", text: "The conversation can't be followed", hint: sentence(reason) };
    }
    this.deps.changed();
  }

  private async pageBack(
    generation: number,
    follower: TranscriptFollower,
    conversation: ConversationSource,
  ): Promise<void> {
    const answer: EarlierAnswer | { kind: "failed"; message: string } = await this.guarded(() => follower.earlier());
    if (generation !== this.generation || this.follower !== follower) return;
    switch (answer.kind) {
      case "lines":
        conversation.prepend(answer.lines);
        this.earlier = "available";
        this.earlierFailures = 0;
        this.epochs += 1;
        // An earlier page can name a sub-agent the window did not, such as the one a pane was opened for.
        this.feedWatch(conversation);
        break;
      case "beginning":
      case "refused":
      case "closed":
        this.earlier = "beginning";
        break;
      case "failed":
      case "unsupported":
        this.earlier = "available";
        this.earlierFailures += 1;
        this.earlierNotBefore = this.deps.clock.now() + backoffAfter(this.earlierFailures);
        break;
    }
    this.deps.changed();
  }
}
