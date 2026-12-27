// The list a person chooses the conversation of a terminal from: whether it is on screen, what it holds and what it says
// when it holds nothing. The session asks for the conversations and acts on the one chosen.
import type { Candidate, Candidates } from "#bind/choice.ts";

export const CHOOSE_HEADLINE = "Choose a conversation";
const NEWEST_FIRST = "The conversations of this folder, newest first.";
const NOTHING_TO_CHOOSE = "This folder has no conversation to choose.";

/** What the chat draws while a conversation is to be chosen. */
export type Choosing = {
  kind: "choosing";
  text: string;
  hint: string;
  /** The conversations, newest first; none while they are read. The same array for as long as they are the same. */
  candidates: readonly Candidate[];
  /** Whether the person opened the list over something they can go back to. */
  back: boolean;
};

type Opened = {
  /** Why the person has to choose; undefined when they asked to. */
  readonly why: string | undefined;
  candidates: readonly Candidate[];
  /** Why there is nothing to choose; undefined while there is, and until the first answer. */
  nothing: string | undefined;
};

const sameCandidate = (a: Candidate, b: Candidate | undefined): boolean =>
  a.sessionId === b?.sessionId && a.title === b.title && a.updatedAt === b.updatedAt && a.asked === b.asked;

const sameCandidates = (a: readonly Candidate[], b: readonly Candidate[]): boolean =>
  a.length === b.length && a.every((candidate, index) => sameCandidate(candidate, b[index]));

/** The list of one terminal's conversations, closed until it is opened. */
export class ChoiceList {
  private opened: Opened | undefined;

  /**
   * Opens the list, unless it is open.
   *
   * @param {string} [why] - Why the person has to choose, as a sentence; absent when they asked to, who can then go back.
   */
  open(why?: string): void {
    this.opened ??= { why, candidates: [], nothing: undefined };
  }

  /** Closes the list; an answer still on its way is then dropped. */
  close(): void {
    this.opened = undefined;
  }

  /**
   * Puts the conversations asked for in the open list.
   *
   * @param {Promise<Candidates>} asked - The conversations of the folder.
   * @param {(reason: string) => string} sentence - Writes a reason as a sentence.
   * @returns {Promise<boolean>} Whether what the list says changed; false once it was closed meanwhile.
   */
  async read(asked: Promise<Candidates>, sentence: (reason: string) => string): Promise<boolean> {
    const opened = this.opened;
    const answer = await asked;
    if (opened === undefined || this.opened !== opened) return false;
    const candidates = answer.kind === "listed" ? answer.candidates : [];
    const emptied = answer.kind === "listed" ? NOTHING_TO_CHOOSE : sentence(answer.reason);
    const nothing = candidates.length === 0 ? emptied : undefined;
    if (nothing === opened.nothing && sameCandidates(candidates, opened.candidates)) return false;
    opened.nothing = nothing;
    opened.candidates = candidates;
    return true;
  }

  /**
   * @param {string} sessionId - A conversation's session.
   * @returns {Candidate | undefined} The conversation as the open list holds it; undefined for one it does not.
   */
  held(sessionId: string): Candidate | undefined {
    return this.opened?.candidates.find((candidate) => candidate.sessionId === sessionId);
  }

  /** @returns {string | undefined} Why the open list holds nothing; undefined while it holds something or was not read. */
  nothing(): string | undefined {
    return this.opened?.nothing;
  }

  /**
   * @returns {Choosing | undefined} What the chat draws; undefined while the list is closed, and while one the person did
   *   not ask for holds nothing, where why the conversation is not known is all there is to say.
   */
  state(): Choosing | undefined {
    if (this.opened === undefined) return undefined;
    const { why, candidates, nothing } = this.opened;
    if (why !== undefined && candidates.length === 0) return undefined;
    const hint = why ?? nothing ?? NEWEST_FIRST;
    return { kind: "choosing", text: CHOOSE_HEADLINE, hint, candidates, back: why === undefined };
  }
}
