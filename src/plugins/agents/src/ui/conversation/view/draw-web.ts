// The links a web search or a page read opens to, under its line in both conversation looks, the first three until their
// count is pressed. The terminal's look draws each as a line, its title cut at the right edge before its site; the cards
// look as a small card with its site's first letter beside its title over its site, the cards in columns of one width. A
// press on a link whose address may be opened hands it to the person's browser; its title and address come from the web
// and are only drawn and handed over.
import { div } from "gpui-kit";
import type { Element } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { withAlpha, type Palette } from "@herdr-ade/look";
import type { CallLink } from "#chat-view/rows.ts";

/** The links shown before the count of the rest. */
const LINKS_SHOWN = 3;
const GAP = 8;
/** The least width of a link's card and the room between two, in pixels. */
const CARD_LEAST = 250;
const CARD_GAP = 6;
const CARD_PAD_X = 10;
const CARD_PAD_Y = 7;
const CARD_RADIUS = 9;
const CARD_PARTS_GAP = 9;
const SQUARE = 20;
const SQUARE_RADIUS = 5;
const LETTER_TEXT = 10.5;
const TITLE_TEXT = 12.5;
const SITE_TEXT = 11.5;
/** The alpha of a link's border while the pointer is over it: the dim color so faded stands out from the border. */
const EDGE_ALPHA = "66";

/** A run of text on one line in a color of the theme, in the font the look writes code in. */
type Run = (text: string, color: string) => Element;

/** The links a draw shows, and how many follow the first ones. */
const shownOf = (links: readonly CallLink[], open: boolean): { shown: readonly CallLink[]; more: number } => ({
  shown: open ? links : links.slice(0, LINKS_SHOWN),
  more: Math.max(0, links.length - LINKS_SHOWN),
});

/** An element of a link, taking the press that opens its address when it may be opened. */
const opening = (element: Element, url: string): Element =>
  element.cursor_pointer().on_click((_event, cx) => cx.open_url(url));

function linkLine(run: Run, id: string, { title, site, url }: CallLink): Element {
  const line = h_flex()
    .id(id)
    .w_full()
    .items_center()
    .gap(GAP)
    .child(run(title, "muted").flex_1().min_w(0).truncate())
    .children(site === undefined ? [] : [run(site, "dim").flex_shrink_0()]);
  return url === undefined ? line : opening(line, url);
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
  const { shown, more } = shownOf(links, open);
  return { lines: shown.map((link, at) => linkLine(run, `${id}-link-${at}`, link)), more };
}

function linkCard(palette: Palette, id: string, { title, site, url }: CallLink): Element {
  const letter = /[\p{L}\p{N}]/u.exec(site ?? title)?.[0].toUpperCase();
  const cut = (text: string, size: number, color: string): Element =>
    div().w_full().truncate().text_size(size).text_color(palette.get(color)).child(text);
  const square = div()
    .size(SQUARE)
    .flex_shrink_0()
    .rounded(SQUARE_RADIUS)
    .flex()
    .items_center()
    .justify_center()
    .bg(palette.get("raised"))
    .text_size(LETTER_TEXT)
    .font_semibold()
    .text_color(palette.get("foreground"))
    .children(letter === undefined ? [] : [letter]);
  const card = h_flex()
    .id(id)
    .w_full()
    .items_center()
    .gap(CARD_PARTS_GAP)
    .px(CARD_PAD_X)
    .py(CARD_PAD_Y)
    .rounded(CARD_RADIUS)
    .border(1)
    .border_color(palette.get("border"))
    .bg(palette.get("background"))
    .child(square)
    .child(
      v_flex()
        .flex_1()
        .min_w(0)
        .child(cut(title, TITLE_TEXT, "foreground"))
        .children(site === undefined ? [] : [cut(site, SITE_TEXT, "dim")]),
    );
  if (url === undefined) return card;
  return opening(card, url).hover((style) => style.border_color(withAlpha(palette.get("dim"), EDGE_ALPHA)));
}

/**
 * The cards of a call's links, in as many columns of one width as the room holds, one at least.
 *
 * @param {readonly CallLink[]} links - Every link of the call.
 * @param {{ id: string, open: boolean, palette: Palette, width: number }} shown - The call's id, whether the links past
 *   the first three show, the theme's colors, and the room the cards have, in pixels.
 * @returns {{ grid: Element, more: number }} The rows of cards, and how many links follow the first three.
 */
export function linkCards(
  links: readonly CallLink[],
  { id, open, palette, width }: { id: string; open: boolean; palette: Palette; width: number },
): { grid: Element; more: number } {
  const { shown, more } = shownOf(links, open);
  const columns = Math.max(1, Math.floor((width + CARD_GAP) / (CARD_LEAST + CARD_GAP)));
  // A place past the last link keeps its width, so the cards of the last row are as wide as the others.
  const cell = (at: number): Element => {
    const link = shown[at];
    return v_flex()
      .flex_1()
      .min_w(0)
      .children(link === undefined ? [] : [linkCard(palette, `${id}-link-${at}`, link)]);
  };
  const rows = Array.from({ length: Math.ceil(shown.length / columns) }, (_, row) =>
    h_flex()
      .w_full()
      .items_start()
      .gap(CARD_GAP)
      .children(Array.from({ length: columns }, (_cell, at) => cell(row * columns + at))),
  );
  return { grid: v_flex().w_full().gap(CARD_GAP).children(rows), more };
}
