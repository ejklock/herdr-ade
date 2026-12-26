// Where the agents shown as chats work and on which branch, looked up by the header, which is always on screen, and shared for the cards and
// the status bar. A look runs two programs, so one is made only when the answer may have changed: a chat opens, or a turn ends. Pure: no
// Herdr, no kit.
import { TERMINAL_PLACES_SHARED, type TerminalPlace } from "@herdr-ade/kernel";
import type { ParkedTerminal } from "#kernel/terminal-places.ts";
import type { SetSharedCommand } from "#ui/switcher/host-commands.ts";

/** Asks where a terminal's foreground program works, and git for the branch there. */
export type LookAtTerminalCommand = { readonly type: "lookAtTerminal"; readonly terminal: string };

/** Where the terminal works; undefined when it could not be asked. */
export type TerminalLooked = {
  readonly type: "terminalLooked";
  readonly terminal: string;
  readonly place: TerminalPlace | undefined;
};

/** What the header knows of the terminals behind the chats. */
export type TerminalLooks = {
  readonly parked: readonly ParkedTerminal[];
  /** The answers of this run, by terminal. */
  readonly known: ReadonlyMap<string, TerminalPlace>;
  /** The looks that have no answer yet; true for one whose turn ended meanwhile, which is made again. */
  readonly asked: ReadonlyMap<string, boolean>;
  /** The terminals that could not be asked about. */
  readonly failed: ReadonlySet<string>;
};

/** Nothing looked at. */
export const NO_TERMINALS: TerminalLooks = { parked: [], known: new Map(), asked: new Map(), failed: new Set() };

type Step = readonly [TerminalLooks, readonly (LookAtTerminalCommand | SetSharedCommand)[]];

const lookAt = (terminal: string): LookAtTerminalCommand => ({ type: "lookAtTerminal", terminal });

const samePlace = (a: TerminalPlace | undefined, b: TerminalPlace | undefined): boolean =>
  a?.folder === b?.folder && a?.branch === b?.branch;

/** Shares the places when an answer changed one; a terminal with no answer in this run keeps the one an earlier run shared. */
function shares({ parked, known }: TerminalLooks): readonly SetSharedCommand[] {
  const now = parked.map(({ terminal, told }) => ({ terminal, told, place: known.get(terminal) ?? told }));
  if (now.every(({ told, place }) => samePlace(told, place))) return [];
  const value = Object.fromEntries(
    now.flatMap(({ terminal, place }) => (place === undefined ? [] : [[terminal, place] as const])),
  );
  return [{ type: "setShared", key: TERMINAL_PLACES_SHARED, value }];
}

/** What is known without the terminals that are no longer behind a chat: back in its pane one may move. */
function forgetGone({ known, asked, failed }: TerminalLooks, parked: readonly ParkedTerminal[]): TerminalLooks {
  const here = new Set(parked.map(({ terminal }) => terminal));
  return {
    parked,
    known: new Map([...known].filter(([terminal]) => here.has(terminal))),
    asked: new Map([...asked].filter(([terminal]) => here.has(terminal))),
    failed: new Set([...failed].filter((terminal) => here.has(terminal))),
  };
}

/** Whether a turn ended since the terminal was last read. A short one is told by its count alone: no draw came while it ran. */
const turnEnded = (was: ParkedTerminal | undefined, { busy, turn }: ParkedTerminal): boolean =>
  !busy && was !== undefined && (was.busy || was.turn !== turn);

/**
 * Takes in the terminals behind the chats: asks for one that is new and for one whose turn ended, and forgets all about one that is no longer
 * behind a chat. O(terminals).
 *
 * @param {TerminalLooks} looks - What is known.
 * @param {readonly ParkedTerminal[]} parked - The terminals behind the chats now.
 * @returns {Step} What is known, the looks to make, and what to share when it changed.
 */
export function takeParked(looks: TerminalLooks, parked: readonly ParkedTerminal[]): Step {
  const kept = forgetGone(looks, parked);
  const before = new Map(looks.parked.map((was) => [was.terminal, was]));
  const ended = new Set(
    parked.filter((now) => turnEnded(before.get(now.terminal), now)).map(({ terminal }) => terminal),
  );
  const isDue = (terminal: string): boolean =>
    ended.has(terminal) || (!kept.known.has(terminal) && !kept.failed.has(terminal));
  const due = new Set(
    parked.map(({ terminal }) => terminal).filter((terminal) => !kept.asked.has(terminal) && isDue(terminal)),
  );
  const again = [...kept.asked].map(([terminal, waits]) => [terminal, waits || ended.has(terminal)] as const);
  const next = {
    ...kept,
    asked: new Map([...again, ...[...due].map((terminal) => [terminal, false] as const)]),
    failed: new Set([...kept.failed].filter((terminal) => !due.has(terminal))),
  };
  return [next, [...[...due].map(lookAt), ...shares(next)]];
}

/**
 * Takes in where a terminal works; nothing for one that is no longer behind a chat.
 *
 * @param {TerminalLooks} looks - What is known.
 * @param {TerminalLooked} answer - The answer.
 * @returns {Step} What is known, the look to make again when a turn ended meanwhile, and what to share when it changed.
 */
export function takeTerminal(looks: TerminalLooks, { terminal, place }: TerminalLooked): Step {
  const again = looks.asked.get(terminal);
  if (again === undefined) return [looks, []];
  const asked = new Map(looks.asked);
  if (again) asked.set(terminal, false);
  else asked.delete(terminal);
  const asks = again ? [lookAt(terminal)] : [];
  if (place === undefined)
    return [{ ...looks, asked, failed: new Set(again ? [...looks.failed] : [...looks.failed, terminal]) }, asks];
  const next = { ...looks, asked, known: new Map([...looks.known, [terminal, place]]) };
  return [next, [...asks, ...shares(next)]];
}

/**
 * Whether a look at a terminal failed, and waits to be made again.
 *
 * @param {TerminalLooks} looks - What is known.
 * @returns {boolean} True while one waits.
 */
export const terminalsWait = ({ failed }: TerminalLooks): boolean => failed.size > 0;

/**
 * Makes the looks that failed again.
 *
 * @param {TerminalLooks} looks - What is known.
 * @returns {Step} What is known, and the looks to make.
 */
export function lookAtTerminalsAgain(looks: TerminalLooks): Step {
  const asks = [...looks.failed].filter((terminal) => !looks.asked.has(terminal));
  const asked = new Map([...looks.asked, ...asks.map((terminal) => [terminal, false] as const)]);
  return [{ ...looks, failed: new Set(), asked }, asks.map(lookAt)];
}
