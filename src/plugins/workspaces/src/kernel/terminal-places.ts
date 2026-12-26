// Where the agents shown as chats work, and the branch there: Herdr 0.1.21 tells both for a terminal in a pane alone, and a chat parks its
// terminal. The header looks them up and shares them; the cards and the status bar read them here. Pure: it imports no Herdr.
import { parseChatPanePairs, parseTerminalPlaces, type TerminalPlace } from "@herdr-ade/kernel";
import { spotsOf, type PlacedPane } from "#kernel/project-spaces.ts";

/** A terminal behind a chat, as far as it says when to look at its place. */
export type ParkedTerminal = {
  readonly terminal: string;
  /** Whether its agent's turn runs. */
  readonly busy: boolean;
  /** How many turns its agent finished, as Herdr counts them. */
  readonly turn: unknown;
  /** The place shared for it so far. */
  readonly told: TerminalPlace | undefined;
};

/** What tells the terminals behind the chats, each read only while a chat is open: a view draws again whenever something it read changes. */
export type ParkedReads = {
  /** What the chat toggle shared under `CHAT_PANES_SHARED`. */
  readonly chatPanes: () => unknown;
  /** What the shared state holds under `TERMINAL_PLACES_SHARED`. */
  readonly places: () => unknown;
  readonly terminals: () => readonly Readonly<Record<string, unknown>>[];
};

/**
 * The live terminals behind the chats. O(1) with no chat open, else O(chats + terminals).
 *
 * @param {ParkedReads} reads - What tells them.
 * @returns {readonly ParkedTerminal[]} The terminals, in the order of the chats, each once.
 */
export function parkedTerminals(reads: ParkedReads): readonly ParkedTerminal[] {
  const behind = new Set(parseChatPanePairs(reads.chatPanes()).map(([, terminal]) => terminal));
  if (behind.size === 0) return [];
  const told = parseTerminalPlaces(reads.places());
  const live = new Map(reads.terminals().map((terminal) => [terminal["address"], terminal]));
  return [...behind].flatMap((terminal) => {
    const listed = live.get(terminal);
    if (listed?.["state"] !== "live") return [];
    return [{ terminal, busy: listed["status"] === "working", turn: listed["turn"], told: told.get(terminal) }];
  });
}

/**
 * The panes with the branch of the agent behind each chat, as its terminal's pane had it. O(1) with no chat open, else O(panes + chats).
 *
 * @param {readonly P[]} panes - The panes Herdr lists.
 * @param {unknown} chatPanes - What the chat toggle shared under `CHAT_PANES_SHARED`.
 * @param {() => unknown} places - What the shared state holds under `TERMINAL_PLACES_SHARED`, read only while a chat is open.
 * @returns {readonly P[]} The panes, in order; the same list while no agent is shown as a chat.
 */
export function withChatBranches<P extends { readonly pane: string; readonly branch?: string | null }>(
  panes: readonly P[],
  chatPanes: unknown,
  places: () => unknown,
): readonly P[] {
  const behind = new Map(parseChatPanePairs(chatPanes));
  if (behind.size === 0) return panes;
  const told = parseTerminalPlaces(places());
  return panes.map((pane) => {
    const terminal = behind.get(pane.pane);
    const branch = terminal === undefined ? undefined : told.get(terminal)?.branch;
    return branch ? { ...pane, branch } : pane;
  });
}

/** A space as `spaces()` lists it, as far as its branch goes. */
type BranchedSpace = {
  readonly id: string;
  /** The branch of the first terminal of the tab it shows, as Herdr 0.1.21 tells it; none when a chat is there. */
  readonly branch?: string | null;
  readonly tabs: readonly { readonly id: string; readonly active?: boolean }[];
};

/**
 * The branch of a space: that of the first pane of the tab it shows that works somewhere, be it a terminal or a chat. O(1) with no chat open,
 * else O(tabs + panes + chats).
 *
 * @param {BranchedSpace} space - The space.
 * @param {readonly PlacedPane[]} panes - The panes Herdr lists.
 * @param {unknown} chatPanes - What the chat toggle shared under `CHAT_PANES_SHARED`.
 * @param {() => unknown} places - What the shared state holds under `TERMINAL_PLACES_SHARED`, read only for a chat.
 * @returns {string | null} The branch; null for none.
 */
export function branchOfSpace(
  space: BranchedSpace,
  panes: readonly PlacedPane[],
  chatPanes: unknown,
  places: () => unknown,
): string | null {
  const listed = space.branch ?? null;
  const behind = new Map(parseChatPanePairs(chatPanes));
  if (behind.size === 0) return listed;
  const shown = new Map(space.tabs.filter((tab) => tab.active).map((tab) => [tab.id, space.id] as const));
  const terminal = spotsOf(panes, shown, behind).get(space.id)?.terminal;
  return terminal === undefined ? listed : (parseTerminalPlaces(places()).get(terminal)?.branch ?? null);
}
