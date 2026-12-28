// The links a web search or a page read opens to, under its line in both conversation looks: each its title, cut at the
// right edge before its site, the first three until their count is pressed. A press on a link whose address may be
// opened hands it to the person's browser; its title and address come from the web and are only drawn and handed over.
import type { Element } from "gpui-kit";
import { h_flex } from "gpui-base";
import type { CallLink } from "#chat-view/rows.ts";

/** The links shown before the count of the rest. */
const LINKS_SHOWN = 3;
const GAP = 8;

/** A run of text on one line in a color of the theme, in the font the look writes code in. */
type Run = (text: string, color: string) => Element;

function linkLine(run: Run, id: string, { title, site, url }: CallLink): Element {
  const line = h_flex()
    .id(id)
    .w_full()
    .items_center()
    .gap(GAP)
    .child(run(title, "muted").flex_1().min_w(0).truncate())
    .children(site === undefined ? [] : [run(site, "dim").flex_shrink_0()]);
  return url === undefined ? line : line.cursor_pointer().on_click((_event, cx) => cx.open_url(url));
}

/**
 * The lines of a call's links.
 *
 * @param {readonly CallLink[]} links - Every link of the call.
 * @param {{ id: string, open: boolean, run: Run }} shown - The call's id, whether the links past the first three show,
 *   and how the look writes a run of text.
 * @returns {{ lines: Element[], more: number }} A line per link shown, and how many links follow the first three.
 */
export function linkLines(
  links: readonly CallLink[],
  { id, open, run }: { id: string; open: boolean; run: Run },
): { lines: Element[]; more: number } {
  const shown = open ? links : links.slice(0, LINKS_SHOWN);
  return {
    lines: shown.map((link, at) => linkLine(run, `${id}-link-${at}`, link)),
    more: Math.max(0, links.length - LINKS_SHOWN),
  };
}
