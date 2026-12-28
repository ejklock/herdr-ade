// What the chat view reads of the app's terminals: the lists a status is read from, what the drawing shows of the one
// terminal a pane is for, and which harness's reading of a prompt or a request answers for a terminal. Every reading
// takes the lists afresh. It imports nothing from Herdr or the kit, so a node test runs it over lists that are fakes.
import { readSnapshot, type UsageSnapshot } from "@herdr-ade/agent-port";
import { agentTurnsOf, parseTerminalPlaces } from "@herdr-ade/kernel";
import type { Observed } from "#chat-view/looks.ts";
import {
  programOf,
  statusOfTerminal,
  type AgentRow,
  type PaneRow,
  type Status,
  type StatusLists,
  type TerminalRow,
} from "#chat-view/state.ts";
import type { AppSeen, SeenAgent, SeenRow } from "#ui/conversation/model.ts";
import {
  holdsMessagesFor,
  writesLateFor,
  promptReaderFor,
  requestAdapterFor,
  shellKeysFor,
  stopKeysCloseFor,
  stopKeysFor,
} from "./registry.ts";
import { statusWordOf } from "./status-word.ts";

/** What the readings take from the host. */
export type TerminalHost = {
  readonly agents: () => AgentRow[];
  readonly panes: () => (PaneRow & { branch: string | null })[];
  /** The app's terminal list, parked terminals included, whose rows the app does not type. */
  readonly terminals: () => Record<string, unknown>[];
  readonly settings: () => Record<string, unknown>;
  readonly layoutOptions: () => Record<string, boolean | string>;
  readonly theme: () => Record<string, string>;
  readonly window: () => { readonly active: boolean } | null;
  /** What the shared state holds under `TERMINAL_PLACES_SHARED`; nothing where no sidebar writes it. */
  readonly places: () => unknown;
  /** What the shared state holds under `BY_TERMINAL_KEY`; nothing where no usage mod runs. */
  readonly usage: () => unknown;
  /** The machines last listed as running on this computer; undefined until a listing answered. */
  readonly local: () => readonly string[] | undefined;
};

/** The readings of the app's terminals, each of the lists as they are when it is called. */
export type TerminalReads = {
  /** Each terminal's address, finished turns, status word, program, labels and title, parked ones included. */
  readonly rows: () => TerminalRow[];
  /** The lists a terminal's status is read from, each read from the app when it is first asked for: at most once a call. */
  readonly statusLists: () => StatusLists;
  /** What the drawing shows of the app, narrowed to one terminal; undefined for a pane that names none. */
  readonly appSeen: (terminal: string | undefined) => AppSeen;
  /** Every terminal's address and its agent's status. */
  readonly observed: () => Observed;
  /** The reading of the prompt of the program in the terminal; undefined for a program with none. */
  readonly promptReader: (terminal: string) => ReturnType<typeof promptReaderFor>;
  /** How the requests of the program in the terminal are read and answered; undefined for a program with none. */
  readonly requestAdapter: (terminal: string) => ReturnType<typeof requestAdapterFor>;
  /** The keys that stop the turn of the program in the terminal; undefined for one that Herdr's own stop key stops. */
  readonly stopKeys: (terminal: string) => ReturnType<typeof stopKeysFor>;
  /** Whether those keys close the program in the terminal when it is in no turn. */
  readonly stopKeysClose: (terminal: string) => boolean;
  /** The keys that have the program in the terminal take a shell command; empty for one that takes none from the chat, undefined for one that takes it with its prefix. */
  readonly shellKeys: (terminal: string) => ReturnType<typeof shellKeysFor>;
  /** Whether the program in the terminal takes no message while it works. */
  readonly holdsMessages: (terminal: string) => boolean;
  /** Whether the program in the terminal is in a turn whose message it writes only later. */
  readonly writesLate: (terminal: string) => boolean;
};

/** The statuses of an agent in a turn: at work, or waiting for the person. */
const IN_A_TURN: ReadonlySet<Status | undefined> = new Set(["working", "blocked"]);

/** A terminal's row as the drawing reads it, with no other field of the app's row. */
const seenRow = (row: TerminalRow): SeenRow => ({
  address: row.address,
  status: typeof row.status === "string" ? row.status : undefined,
  program: programOf(row),
});

/** A terminal's agent as the drawing reads it, with no other field of the app's entry. */
const seenAgent = ({ address, status, program }: AgentRow): SeenAgent => ({
  address,
  status,
  program: { name: program.name },
});

/** The branch of the pane that shows the terminal; of a terminal in no pane, the one looked up for it, or undefined for none. */
function branchOf(terminal: string | undefined, panes: ReturnType<TerminalHost["panes"]>, places: () => unknown) {
  if (terminal === undefined) return undefined;
  const pane = panes.find((candidate) => candidate.terminal === terminal);
  return pane === undefined ? parseTerminalPlaces(places()).get(terminal)?.branch : pane.branch;
}

/** The usage published for the terminal; undefined for none, or for a value of another shape. */
function usageOf(terminal: string | undefined, byTerminal: unknown): UsageSnapshot | undefined {
  if (terminal === undefined || typeof byTerminal !== "object" || byTerminal === null) return undefined;
  return Object.hasOwn(byTerminal, terminal)
    ? readSnapshot((byTerminal as Record<string, unknown>)[terminal])
    : undefined;
}

/** A read of the host made when its value is first asked for, and never again. */
function onFirstAsk<Value>(read: () => Value): () => Value {
  let held: { readonly value: Value } | undefined;
  return () => (held ??= { value: read() }).value;
}

/**
 * The readings of the app's terminals.
 *
 * @param {TerminalHost} host - The app's lists, its settings and look, and the machines last listed.
 * @returns {TerminalReads} The readings; none keeps anything between two calls.
 */
export function terminalReads(host: TerminalHost): TerminalReads {
  const rows = (): TerminalRow[] =>
    host.terminals().map((row) => ({
      address: String(row["address"]),
      turn: row["turn"],
      status: statusWordOf(row),
      program: row["program"],
      labels: row["labels"],
      title: row["title"],
    }));
  // An agent's own report answers for its terminal, which leaves the panes and the terminals, the longer lists, unread.
  const statusLists = (): StatusLists => {
    const given = { agents: onFirstAsk(host.agents), panes: onFirstAsk(host.panes), terminals: onFirstAsk(rows) };
    return {
      get agents() {
        return given.agents();
      },
      get panes() {
        return given.panes();
      },
      get terminals() {
        return given.terminals();
      },
    };
  };
  const programKeyOf = (terminal: string): string | undefined => {
    const row = rows().find((candidate) => candidate.address === terminal);
    return row && programOf(row)?.key;
  };
  /** What is read of the program in a terminal by its key; undefined for a terminal with none. */
  const ofProgram = <T>(terminal: string, read: (key: string) => T): T | undefined => {
    const key = programKeyOf(terminal);
    return key === undefined ? undefined : read(key);
  };

  return {
    rows,
    statusLists,
    appSeen: (terminal) => {
      const given = host.settings();
      const panes = host.panes();
      const lists: StatusLists = { agents: host.agents(), panes, terminals: rows() };
      const row = lists.terminals.find((candidate) => candidate.address === terminal);
      const agent = lists.agents.find((candidate) => candidate.address === terminal);
      return {
        options: host.layoutOptions(),
        theme: host.theme(),
        zoom: Number(given["zoom"] ?? 1) || 1,
        mono: String(given["font_family"] ?? ""),
        branch: branchOf(terminal, panes, host.places),
        row: row && seenRow(row),
        agent: agent && seenAgent(agent),
        status: terminal === undefined ? undefined : statusOfTerminal(terminal, lists),
        turns: { active: host.window()?.active === true, ...agentTurnsOf(row ?? {}) },
        usage: usageOf(terminal, host.usage()),
        local: host.local(),
      };
    },
    observed: () => {
      const lists = statusLists();
      return lists.terminals.map((row) => [row.address, statusOfTerminal(row.address, lists)] as const);
    },
    promptReader: (terminal) => ofProgram(terminal, promptReaderFor),
    requestAdapter: (terminal) => ofProgram(terminal, requestAdapterFor),
    stopKeys: (terminal) => ofProgram(terminal, stopKeysFor),
    stopKeysClose: (terminal) => ofProgram(terminal, stopKeysCloseFor) === true,
    shellKeys: (terminal) => ofProgram(terminal, shellKeysFor),
    holdsMessages: (terminal) => ofProgram(terminal, holdsMessagesFor) === true,
    writesLate: (terminal) =>
      ofProgram(terminal, writesLateFor) === true && IN_A_TURN.has(statusOfTerminal(terminal, statusLists())),
  };
}
