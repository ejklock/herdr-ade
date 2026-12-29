// What the plugin has of one agent harness, and the parts the harnesses' own files (`harnesses/`) are put together from.
import type {
  ConversationSource,
  Exec,
  HelperRunners,
  HelperTarget,
  ReadPrompt,
  RequestAdapter,
} from "@herdr-ade/agent-port";
import { TerminalBinder, type BindHarness, type HcRun } from "#bind/bind.ts";
import { ChoiceBinder, type ChoiceHarness, type ChoiceMemory } from "#bind/choice.ts";
import type { SessionAdapter } from "#chat-view/session.ts";
import type { Clock, TranscriptFollower } from "#follow/follow.ts";
import type { PublishUsage, ToldUsage, UsageTarget, UsageWatch } from "#reader/read.ts";
import type { UsageHost } from "#usage/claude-usage.ts";
import { RecordedUsageWatch, type RecordedWatchDeps } from "#usage/recorded-watch.ts";

/**
 * What a harness's session adapter is built from: the mod's helper runners, the clock, Herdr's `exec` and the conversations
 * people chose for their terminals.
 */
export type SessionWiring = { runners: HelperRunners; clock: Clock; exec: Exec; choices: ChoiceMemory };

/** What the chat has of a harness it can show. */
export type ChatSupport = {
  /** How the harness's prompt is read off its screen; undefined for a harness whose screen the chat cannot read yet. */
  prompt: ReadPrompt | undefined;
  /**
   * How the harness's questions, plans and permissions are read off its screen and answered with keys; undefined for a
   * harness whose requests the chat cannot read yet.
   */
  requests: RequestAdapter | undefined;
  /**
   * The keys that stop the harness's turn, as `hc keys` names them; absent for one that Herdr's own stop key stops: Esc, or
   * Ctrl+C for a harness that reports no status.
   */
  stopKeys?: readonly string[];
  /** Those keys close the harness when it is in no turn, so the chat asks whether it is in one just before it presses them. */
  stopKeysClose?: true;
  /**
   * The keys that have the harness take the next line as a shell command, as `hc keys` names them; empty for one that no key
   * has take it, so that the chat refuses the command; absent for one that takes a line pasted with its prefix before it.
   */
  shellKeys?: readonly string[];
  /** The harness takes no message while it works, so the chat keeps each until the turn ends, whatever the person chose for Enter. */
  holdsMessages?: true;
  /** The harness writes the person's message only once its first step is over, so the chat shows it for as long as the harness works. */
  writesLate?: true;
  /** The session adapter for a mod's wiring: it binds the terminal, follows its transcript and asks for its commands. */
  session(wiring: SessionWiring): SessionAdapter;
};

/** One agent harness: its conversation, what the chat has of it and its usage. */
export type HarnessAdapter = {
  newConversation(): ConversationSource;
  /** Absent for a harness whose conversation is read but which the chat cannot show yet. */
  chat: ChatSupport | undefined;
  /** Absent for a harness whose usage the plugin does not compute yet. */
  usage: UsageSupport | undefined;
};

/** What a harness's usage watch is built from: the helper runners, the clock, Herdr's `hc` and `exec`, and the app home. */
export type UsageWiring = { runners: HelperRunners; clock: Clock; hc: HcRun; exec: Exec; host: UsageHost };

/** The watch of one terminal of a harness: it publishes the terminal's usage snapshot each time it changes, going on from what was told before while the terminal is in that session. */
export type TerminalWatcher = (target: UsageTarget, publish: PublishUsage, before?: ToldUsage) => UsageWatch;

/** What the plugin has of a harness's usage. */
export type UsageSupport = {
  /** The watcher for a wiring; what the watches of its terminals share (the binder, the token totals, the limits read) is made once. */
  watcher(wiring: UsageWiring): TerminalWatcher;
};

/** The part of a session adapter that binds its terminals, through one binder of the harness's own. */
export function boundBy(
  harness: BindHarness,
  { runners, clock }: SessionWiring,
): Pick<SessionAdapter, "bind" | "forget"> {
  const binder = new TerminalBinder(harness, runners, clock.now);
  return { bind: (terminal) => binder.bindTerminal(terminal), forget: (terminal) => binder.forget(terminal) };
}

/** The part of a session adapter that binds its terminals, to what a person chose where the harness does not tell. */
export function boundByChoice(
  harness: BindHarness,
  listed: ChoiceHarness,
  { runners, clock, choices }: SessionWiring,
): Pick<SessionAdapter, "bind" | "forget" | "choice"> {
  const evidence = new TerminalBinder(harness, runners, clock.now);
  const binder = new ChoiceBinder(listed, evidence, runners, choices);
  return {
    bind: (terminal) => binder.bindTerminal(terminal),
    forget: (terminal) => evidence.forget(terminal),
    choice: {
      list: (target, store, folder) => binder.list(target, store, folder),
      choose: (terminal, store, chosen) => binder.choose(terminal, store, chosen),
    },
  };
}

/** A harness that records its usage in the transcript a terminal is bound to. */
export type RecordedUsageHarness = {
  bind: BindHarness;
  /** The agent's name in the snapshot. */
  agent: string;
  newTally: RecordedWatchDeps["newTally"];
  /** Follows the transcript; `session` is the one bound, for a harness that keeps them all in one database. */
  follow(wiring: UsageWiring, target: HelperTarget, transcript: string, session: string): TranscriptFollower;
};

/**
 * The usage of a harness that records it in its transcript.
 *
 * @param {RecordedUsageHarness} harness - How its terminals are bound, its transcripts followed and their usage summed.
 * @returns {UsageSupport} The watch of its terminals, which share one binder.
 */
export const recordedUsage = ({ bind, agent, newTally, follow }: RecordedUsageHarness): UsageSupport => ({
  watcher: (wiring) => {
    const { runners, clock, hc } = wiring;
    const binder = new TerminalBinder(bind, runners, clock.now);
    return (target, publish, before) =>
      new RecordedUsageWatch(
        {
          agent,
          hc,
          bind: (terminal) => binder.bindTerminal(terminal),
          follow: (followed, transcript, session) => follow(wiring, followed, transcript, session),
          newTally,
          clock,
        },
        target,
        publish,
        before,
      );
  },
});
