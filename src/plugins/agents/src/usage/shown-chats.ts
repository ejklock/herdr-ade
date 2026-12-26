// The chats whose usage the bar shows now, told from what Herdr lists: no chat asks for its own, so none is left asked for by
// a chat that went away without a word. Pure: it imports nothing of Herdr or the kit.
import { parseChatPanePairs } from "@herdr-ade/kernel";
import { shownTerminalOf } from "#chat-view/shown.ts";
import type { ChatUsage, UsageTarget } from "#reader/read.ts";

/** What tells which chats are on screen. */
export type ChatsSeen = {
  /** The pairs the chat toggle shares, of each chat pane with the terminal it stands in for. */
  readonly chatPanes: unknown;
  readonly panes: readonly { readonly pane: string; readonly tab: string }[];
  /** The tab on screen; undefined while the window shows none or is not on screen itself. */
  readonly tab: string | undefined;
  /** Herdr's list of terminals, those in no pane included. */
  readonly terminals: readonly { readonly address: string; readonly program?: unknown }[];
  /** The machines that run on this computer; undefined until a listing answered. */
  readonly local: ReadonlySet<string> | undefined;
};

/**
 * The chats on screen, and all that are open. O(chats × terminals + panes), read every two seconds.
 *
 * @param {ChatsSeen} seen - The shared pairs, the panes, the tab on screen, the terminals and the machines.
 * @returns {ChatUsage} The terminals of the chats in the tab on screen, with an empty program while Herdr names none; and those of
 *   every chat whose terminal is there. A chat on another machine is not wanted until the machines are known.
 */
export function chatUsage({ chatPanes, panes, tab, terminals, local }: ChatsSeen): ChatUsage {
  const listed = new Set(terminals.map(({ address }) => address));
  const pairs = parseChatPanePairs(chatPanes).filter(([, terminal]) => listed.has(terminal));
  const inFront = new Set(tab === undefined ? [] : panes.filter((pane) => pane.tab === tab).map(({ pane }) => pane));
  const wanted = pairs.flatMap(([pane, terminal]): UsageTarget[] => {
    if (!inFront.has(pane)) return [];
    const shown = shownTerminalOf({ terminal, terminals: [...terminals], local });
    return shown === undefined ? [] : [{ terminal, machine: shown.machine, program: shown.programKey }];
  });
  return { wanted, open: new Set(pairs.map(([, terminal]) => terminal)) };
}
