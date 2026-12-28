// Draws the conversation's cards look, chosen in Settings > Look beside the terminal's: a tool group is a rounded card
// whose header opens it, its calls inside under a line. Each call's line holds its kind's icon in a tile, its name in the
// app's font, what it acted on or says it does, its detail in a pill and, when a press on the line opens something, a
// chevron at its end. Under the name stand a command's black block, and in sunken wells the fields and result of any
// other call once opened, a program's first lines at once and a failed call's error; an opened call's links are small
// cards in columns. A change to a file is a card whose header bar holds its file and its counts in pills, and whose lines
// sit under two gutters (the old file's number and the new file's) with a bar in the change's color at the left of each
// changed line; the person's message is a bubble in the theme's accent color. The texts, folds and "… +N lines" are
// draw-tools.ts's, so both looks read the same rows.
import { div } from "gpui-kit";
import type { Element } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { STATUS_PULSE, withAlpha, type ChangeTint, type Color, type Palette } from "@herdr-ade/look";
import {
  OPEN_VALUE_LEAST,
  besideFirstLine,
  callFold,
  codeUnder,
  editTints,
  fieldText,
  lineWords,
  mono,
  moreFold,
  moreLines,
  opensUp,
  pressedToOpen,
  showMore,
  shownClosed,
  tintOf,
  type ToolDrawEnv,
} from "./draw-tools.ts";
import { outputFold, shellCallBlock } from "./draw-shell.ts";
import { linkCards } from "./draw-web.ts";
import { icon } from "#ui/conversation/view/primitives.ts";
import {
  callResultLines,
  foldedResultLines,
  type CallContent,
  type CallLink,
  type DiffLineRow,
  type EditRow,
  type FieldsContent,
  type ToolCallRow,
  type ToolResultRow,
} from "#chat-view/rows.ts";
import { scrollBox } from "#ui/conversation/view/scroll-box.ts";
import type { BlockScrolls } from "#ui/blocks/view/block-view.ts";

const CARD_RADIUS = 12;
const WELL_RADIUS = 8;
const BUBBLE_TAIL = 6;
const PAD_X = 12;
const PAD_Y = 9;
const GAP = 8;
const STACK = 6;
const ICON = 13;
const NAME_TEXT = 12;
const GUTTER = 34;
const SIGN = 16;
const BAR = 3;
const PILL_PAD_X = 7;
const OUTPUT_MAX_HEIGHT = 240;
/** The line height of a change's lines, as a multiple of the text size. */
const DIFF_LINE_HEIGHT = 1.7;

const CARD_BORDER = 1;
/** The height of a tool group's header, over its calls. */
export const CARD_HEADER_HEIGHT = 42;
const HEADER_PAD_X = 14;
const HEADER_GAP = 10;
const CALLS_PAD = 6;
/** The room between two calls of a group. */
export const CARD_CALL_GAP = 0;
/** What stands over the first call of a group: the card's border, its header, and the line and padding under it. */
export const CARD_CALLS_INSET = CARD_BORDER + CARD_HEADER_HEIGHT + CARD_BORDER + CALLS_PAD;
const LINE_LEAST = 38;
const LINE_PAD_X = 8;
const LINE_PAD_Y = 6;
const LINE_RADIUS = 8;
const LINE_GAP = 10;
const TILE = 26;
const TILE_RADIUS = 7;
const TILE_ICON = 14;
const CHEVRON = 14;
const CALL_TEXT = 13;
/** The line height of an open call's wrapped value, as a multiple of its text size. */
const VALUE_LINE_HEIGHT = 1.5;
/** What puts the middle of a value's first line at the middle of the tile. */
const WRAPPED_PAD = (TILE - CALL_TEXT * VALUE_LINE_HEIGHT) / 2;
const DETAIL_TEXT = 11.5;
const DETAIL_PAD_X = 9;
const DETAIL_PAD_Y = 2;
/** How far what a line opens to sits in from the line's padding, so that it starts under the call's name. */
const BODY_INDENT = TILE + LINE_GAP;
const BODY_PAD_TOP = 2;
const BODY_PAD_BOTTOM = 10;
/** How far what a call opens to sits in from the left of its line. */
export const CARD_BODY_LEFT = LINE_PAD_X + BODY_INDENT;
/** How much narrower than the conversation's column what a call opens to is. */
export const CARD_INSET = 2 * (CARD_BORDER + CALLS_PAD) + CARD_BODY_LEFT + LINE_PAD_X;
/** The alphas of the raised color as a card's fill and as a tint under the pointer. */
const CARD_FILL_ALPHA = "48";
const HOVER_ALPHA = "99";
/** The alpha of a status color as the fill of a running or failed call's tile and pill. */
const STATE_ALPHA = "2b";

/** The tint of what the pointer is over. */
const hovered = (palette: Palette): Color => withAlpha(palette.get("raised"), HOVER_ALPHA);

/**
 * The person's message as the cards look draws it: the bubble in the accent color, its text in the accent's own ink,
 * its corner by the free side squarer, as a speech bubble's tail.
 *
 * @param {Palette} palette - The theme's colors.
 * @param {Element} bubble - The bubble's box with its size and padding.
 * @returns {Element} The bubble, colored.
 */
export function accentBubble(palette: Palette, bubble: Element): Element {
  return bubble
    .rounded_br(BUBBLE_TAIL)
    .bg(palette.get("accent"))
    .text_color(palette.get("accent_foreground"))
    .shadow_sm();
}

/**
 * A tool group as a card: its header with room around it and a tint when the pointer is over it, then its folding
 * content, all in a rounded box faintly filled with the raised color.
 *
 * @param {Palette} palette - The theme's colors.
 * @param {(header: (element: Element) => Element, body: (calls: Element[]) => Element[]) => Element} fold - Draws the group's folding row from the card's header and body.
 * @returns {Element} The card.
 */
export function groupCard(
  palette: Palette,
  fold: (header: (element: Element) => Element, body: (calls: Element[]) => Element[]) => Element,
): Element {
  const header = (element: Element): Element =>
    element
      .px(HEADER_PAD_X)
      .gap(HEADER_GAP)
      .hover((style) => style.bg(hovered(palette)));
  const body = (calls: Element[]): Element[] => [
    v_flex()
      .w_full()
      .gap(CARD_CALL_GAP)
      .p(CALLS_PAD)
      .border_t(CARD_BORDER)
      .border_color(palette.get("border"))
      .children(calls),
  ];
  return v_flex()
    .w_full()
    .rounded(CARD_RADIUS)
    .border(CARD_BORDER)
    .border_color(palette.get("border"))
    .bg(withAlpha(palette.get("raised"), CARD_FILL_ALPHA))
    .overflow_hidden()
    .child(fold(header, body));
}

/** The icon of each kind of call of fields that has one of its own. */
const FIELDS_ICONS: Readonly<Record<NonNullable<FieldsContent["did"]>, string>> = {
  "web-search": "search",
  "web-page": "globe",
  program: "code",
  message: "message-square",
};

/** The icon a call shows by what it did; a wrench for a call of no kind of its own. */
function callIcon(content: CallContent): string {
  if (content.kind === "command") return "square-terminal";
  if (content.kind === "line") return content.did === "read" ? "file" : "search";
  return content.did === undefined ? "wrench" : FIELDS_ICONS[content.did];
}

/** A call's state as its tile and pill show it: the fill behind, and the theme's color on it. */
function toneOf(env: ToolDrawEnv, result: ToolResultRow | undefined): { fill: Color; ink: string } {
  if (result !== undefined && !result.failed) return { fill: env.palette.get("raised"), ink: "muted" };
  const ink = result === undefined ? "working" : "blocked";
  return { fill: withAlpha(env.palette.get(ink), STATE_ALPHA), ink };
}

/** A call's icon in its tile: its kind's, or a crossed circle once it failed; it pulses while the call runs. */
function callTile(env: ToolDrawEnv, row: ToolCallRow): Element {
  const { result } = row;
  const { fill, ink } = toneOf(env, result);
  const name = result?.failed === true ? "circle-x" : callIcon(row.content);
  const mark = icon(env, name, ink, TILE_ICON).id(`${row.id}-mark`);
  return (
    div()
      .size(TILE)
      .flex_shrink_0()
      .rounded(TILE_RADIUS)
      .flex()
      .items_center()
      .justify_center()
      .bg(fill)
      // The icon alone pulses: Herdr fades a bare icon without drawing the conversation again.
      .child(result === undefined ? mark.loop("opacity", STATUS_PULSE) : mark)
  );
}

/** A call's detail in a round pill, "running" for one that runs with none; nothing for any other call with none. */
function callPill(env: ToolDrawEnv, result: ToolResultRow | undefined, detail: string | undefined): Element[] {
  const said = detail ?? (result === undefined ? "running" : undefined);
  if (said === undefined) return [];
  const { fill, ink } = toneOf(env, result);
  return [
    div()
      .flex_shrink_0()
      .px(DETAIL_PAD_X)
      .py(DETAIL_PAD_Y)
      .rounded_full()
      .bg(fill)
      .text_size(DETAIL_TEXT)
      .text_color(env.palette.get(ink))
      .whitespace_nowrap()
      .child(said),
  ];
}

/** A line of text in the app's font, as a call's line writes it. */
const words = (env: ToolDrawEnv, text: string, color = "muted"): Element =>
  div().text_size(CALL_TEXT).text_color(env.palette.get(color)).whitespace_nowrap().child(text);

/** The same, ending in "…" when the space left is too narrow for it. */
const cutWords = (env: ToolDrawEnv, text: string, color = "muted"): Element =>
  words(env, text, color).min_w(0).truncate();

/** What a call's line holds beside its icon and name, and whether it opens and stands open. */
type CardsLine = { main: Element[]; detail: string | undefined; opens: boolean; open: boolean };

/**
 * A call's line: its tile, its name, what it acted on cut at the right edge, its detail in a pill and, when it opens,
 * a chevron. Open with a value, which is then wrapped, the others stand beside the value's first line.
 */
function callLine(env: ToolDrawEnv, row: ToolCallRow, { main, detail, opens, open }: CardsLine): Element {
  const wraps = open && main.length > 0;
  const side = (thing: Element): Element => (wraps ? besideFirstLine(env, thing).h(TILE) : thing);
  const level = (text: Element): Element => (wraps ? text.pt(WRAPPED_PAD).line_height(VALUE_LINE_HEIGHT) : text);
  const chevron = opens ? [side(icon(env, open ? "chevron-down" : "chevron-right", "dim", CHEVRON))] : [];
  const line = h_flex().w_full().min_h(LINE_LEAST).px(LINE_PAD_X).py(LINE_PAD_Y).rounded(LINE_RADIUS).gap(LINE_GAP);
  return (wraps ? line.items_start() : line.items_center())
    .child(side(callTile(env, row)))
    .child(level(cutWords(env, row.name, "foreground").font_semibold()))
    .child(
      level(
        h_flex()
          .flex_1()
          .min_w(wraps ? OPEN_VALUE_LEAST : 0)
          .overflow_x_hidden()
          .children(main),
      ),
    )
    .children(callPill(env, row.result, detail).map(side))
    .children(chevron);
}

/** What a call opens to, under its name; nothing for a call with nothing under its line. */
const callBody = (held: Element[]): Element[] =>
  held.length === 0
    ? []
    : [
        v_flex()
          .w_full()
          .pl(CARD_BODY_LEFT)
          .pr(LINE_PAD_X)
          .pt(BODY_PAD_TOP)
          .pb(BODY_PAD_BOTTOM)
          .gap(STACK)
          .children(held),
      ];

/** What a well holds: a call's fields, or what it answered, in the blocked color when it failed. */
type WellContent = { lines: readonly string[]; failed: boolean; part: keyof BlockScrolls };

/** A sunken, rounded box of lines. */
function sunken(env: ToolDrawEnv, lines: Element[]): Element {
  return v_flex()
    .px(PAD_X - 2)
    .py(GAP)
    .gap(0)
    .rounded(WELL_RADIUS)
    .bg(env.palette.get("background"))
    .border(1)
    .border_color(env.palette.get("border"))
    .children(lines);
}

/** Lines in a sunken, rounded well, each wrapped when it is wider than the well, scrolling past a height. */
function well(env: ToolDrawEnv, id: string, { lines, failed, part }: WellContent): Element {
  const column = sunken(
    env,
    lines.map((line) => mono(env, line, failed ? "blocked" : "muted").whitespace_normal()),
  );
  return scrollBox(id, column, { most: OUTPUT_MAX_HEIGHT, scroll: env.scrolls?.[part] });
}

/** A failed call's error in a well under its line; nothing for a call that ran well or still runs. */
const failure = (env: ToolDrawEnv, row: ToolCallRow, result: ToolResultRow | undefined): Element[] =>
  result?.failed === true
    ? [well(env, `${row.id}-error`, { lines: result.text.split("\n"), failed: true, part: "output" })]
    : [];

/** An opened call's links as cards in the room its body has, over "… +N links" while some are hidden. */
function cardsOfLinks(env: ToolDrawEnv, row: ToolCallRow, links: readonly CallLink[]): Element[] {
  const fold = outputFold(row);
  const { grid, more } = linkCards(links, {
    id: row.id,
    open: env.disclosure.isOpen(fold),
    palette: env.palette,
    width: env.column - CARD_INSET,
  });
  return [grid, ...showMore(env, fold, more, 0, "link")];
}

/**
 * What a call of fields holds under its line. Open: its other fields in a well, its links as cards, then its result's
 * first lines in a well over "… +N lines", unless its links say all the result holds. A failed call's error shows whether
 * it is open or not.
 */
function fieldsAndResult(env: ToolDrawEnv, row: ToolCallRow, content: FieldsContent, open: boolean): Element[] {
  const { fields, links, hidesResult } = content;
  const given = !open
    ? []
    : [
        ...(fields.length === 0
          ? []
          : [well(env, `${row.id}-input`, { lines: fields.map(fieldText), failed: false, part: "input" })]),
        ...(links === undefined ? [] : cardsOfLinks(env, row, links)),
      ];
  const { result } = row;
  if (result === undefined) return given;
  if (result.failed) {
    const lines = callResultLines(result);
    return lines.length === 0
      ? given
      : [...given, well(env, `${row.id}-error`, { lines, failed: true, part: "output" })];
  }
  if (!open || hidesResult === true) return given;
  const fold = outputFold(row);
  const { lines, more } = foldedResultLines(result, env.disclosure.isOpen(fold));
  if (lines.length === 0) return given;
  return [
    ...given,
    well(env, `${row.id}-result`, { lines, failed: false, part: "output" }),
    ...showMore(env, fold, more, PAD_X - 2),
  ];
}

/** A call's line as the press that opens it, tinted while the pointer is over it. */
const pressable = (env: ToolDrawEnv, row: ToolCallRow, line: Element): Element =>
  pressedToOpen(env, row, line).hover((style) => style.bg(hovered(env.palette)));

/** A call with no drawing of its own: its line with its main field, pressed to open what else it holds, over its program. */
function fieldsCall(env: ToolDrawEnv, row: ToolCallRow, content: FieldsContent): Element[] {
  const opens = opensUp(row, content);
  const open = opens && env.disclosure.isOpen(callFold(row));
  const { main } = content;
  const value =
    main === undefined
      ? []
      : [open ? words(env, main).flex_1().min_w(0).whitespace_normal() : cutWords(env, shownClosed(main))];
  const line = callLine(env, row, { main: value, detail: content.detail, opens, open });
  // The count of a program's lines stands inside its well.
  const code = codeUnder(env, row, {
    code: content.code,
    open,
    box: (lines, more) => [sunken(env, [...lines, ...more])],
    indent: 0,
  });
  return [
    opens ? pressable(env, row, line) : line,
    ...callBody([...code, ...fieldsAndResult(env, row, content, open)]),
  ];
}

/** A line that opens to nothing: a command's or a read's and a search's. */
const closedLine = (env: ToolDrawEnv, row: ToolCallRow, main: Element[], detail: string | undefined): Element =>
  callLine(env, row, { main, detail, opens: false, open: false });

/**
 * One call of a tool group, in the cards look.
 *
 * @param {ToolDrawEnv} env - The colors, the code font, the column's width and the rows kept open.
 * @param {ToolCallRow} row - The call: its name, what it did and its result.
 * @returns {Element} The call's line, and under it a command's output, a program's lines, the fields and result of a
 *   call that was opened, or a failure.
 */
export function drawCardsToolCall(env: ToolDrawEnv, row: ToolCallRow): Element {
  const { content } = row;
  const column = v_flex().w_full().gap(0);
  switch (content.kind) {
    case "command": {
      const about = content.about === undefined ? [] : [cutWords(env, shownClosed(content.about))];
      return column
        .child(closedLine(env, row, about, content.status))
        .children(callBody([shellCallBlock(env, row, content, CARD_INSET)]));
    }
    case "line": {
      const folder = content.folder === "" ? [] : [cutWords(env, content.folder, "dim")];
      return column
        .child(closedLine(env, row, [...folder, cutWords(env, content.target)], content.detail))
        .children(callBody(failure(env, row, row.result)));
    }
    case "fields":
      return column.children(fieldsCall(env, row, content));
  }
}

/** A gutter of line numbers: right-aligned, in the change's accent on a changed line and dim on a kept one. */
function gutter(env: ToolDrawEnv, tint: ChangeTint | undefined, value: number | undefined, width: number): Element {
  const text = value === undefined ? "" : String(value);
  const run = tint === undefined ? mono(env, text, "dim") : mono(env, text).text_color(tint.accent);
  return div().w(width).flex_none().flex().justify_end().pr(STACK).child(run);
}

/** One line of a change: the old and the new number, the - or + mark, the words; a changed line on its tint with a bar at its left. */
function diffLine(env: ToolDrawEnv, tints: ReturnType<typeof editTints>, line: DiffLineRow): Element {
  const tint = tintOf(tints, line);
  const sign = line.op === "remove" ? "-" : line.op === "add" ? "+" : "";
  const row = h_flex()
    .w_full()
    .items_center()
    .line_height(DIFF_LINE_HEIGHT)
    .border_l(BAR)
    .child(gutter(env, tint, line.oldNumber, GUTTER))
    .child(gutter(env, tint, line.newNumber, GUTTER))
    .child(
      div()
        .w(SIGN)
        .flex_none()
        .flex()
        .justify_center()
        .child(tint === undefined ? mono(env, sign, "dim") : mono(env, sign).text_color(tint.accent)),
    )
    .child(
      h_flex()
        .flex_1()
        .min_w(0)
        .pr(PAD_X)
        .overflow_x_hidden()
        .children(lineWords(env, tint, line)),
    );
  return tint === undefined ? row.border_color(env.palette.get("raised")) : row.bg(tint.line).border_color(tint.accent);
}

/** Hunks as lines, a "⋮" between two of them. */
function hunkLines(env: ToolDrawEnv, tints: ReturnType<typeof editTints>, hunks: EditRow["hunks"]): Element[] {
  const between = (): Element =>
    h_flex()
      .w_full()
      .pl(BAR + 2 * GUTTER)
      .py(2)
      .child(mono(env, "⋮", "dim"));
  return hunks.flatMap((hunk, index) => [
    ...(index === 0 ? [] : [between()]),
    ...hunk.map((line) => diffLine(env, tints, line)),
  ]);
}

/** A count in a small pill on its tint: "+3" on the added tint, "−1" on the removed one. */
function pill(env: ToolDrawEnv, text: string, tint: ChangeTint): Element {
  return div().px(PILL_PAD_X).rounded_full().bg(tint.line).child(mono(env, text).text_color(tint.accent));
}

/** What a change did, in pills at the right of its header; "no changes" for one that left the file as it was. */
function counts(env: ToolDrawEnv, row: EditRow, tints: ReturnType<typeof editTints>): Element {
  const shown =
    row.hunks.length === 0 && row.added === 0 && row.removed === 0
      ? [mono(env, "no changes", "dim")]
      : [pill(env, `+${row.added}`, tints.added), pill(env, `−${row.removed}`, tints.removed)];
  return h_flex().flex_shrink_0().gap(STACK).children(shown);
}

/** The header bar of a change: the pen, "Update", the folder dim and the file in bold, cut at the right, and the counts. */
function editHeader(env: ToolDrawEnv, row: EditRow, tints: ReturnType<typeof editTints>): Element {
  const file = div()
    .min_w(0)
    .truncate()
    .text_size(NAME_TEXT)
    .font_semibold()
    .text_color(env.palette.get("foreground"))
    .child(row.file);
  const folder =
    row.folder === ""
      ? []
      : [div().min_w(0).truncate().text_size(NAME_TEXT).text_color(env.palette.get("dim")).child(row.folder)];
  const color = row.result === undefined ? "working" : row.result.failed ? "blocked" : "accent";
  return h_flex()
    .w_full()
    .items_center()
    .gap(GAP)
    .px(PAD_X)
    .py(PAD_Y)
    .bg(env.palette.get("hover"))
    .border_b(1)
    .border_color(env.palette.get("border"))
    .child(icon(env, "square-pen", color, ICON))
    .child(
      div()
        .flex_shrink_0()
        .text_size(NAME_TEXT)
        .font_semibold()
        .text_color(env.palette.get("foreground"))
        .child(row.title),
    )
    .child(
      h_flex()
        .flex_1()
        .min_w(0)
        .overflow_x_hidden()
        .children([...folder, file]),
    )
    .child(counts(env, row, tints));
}

/**
 * A change to a file in the cards look, drawn open: a card with its header bar and its first lines, the rest behind
 * "… +N lines".
 *
 * @param {ToolDrawEnv} env - The colors, the code font and the rows kept open.
 * @param {EditRow} row - The change: the file, the counts, the numbered lines and the result.
 * @returns {Element} The card; the count of the lines left out, and the error of a failed change, inside it.
 */
export function drawCardsEdit(env: ToolDrawEnv, row: EditRow): Element {
  const tints = editTints(env);
  const fold = moreFold(row);
  const lines = hunkLines(env, tints, row.more > 0 && !env.disclosure.isOpen(fold) ? row.head : row.hunks);
  const omitted =
    row.omitted === 0
      ? []
      : [
          h_flex()
            .pl(BAR + 2 * GUTTER + SIGN)
            .child(mono(env, `… ${moreLines(row.omitted)}`, "dim")),
        ];
  // A change with no line to show (an empty file made, a file written with what it held) is its header alone.
  const body = row.hunks.every((hunk) => hunk.length === 0)
    ? []
    : [
        v_flex()
          .w_full()
          .py(STACK)
          .children([...lines, ...showMore(env, fold, row.more, BAR + 2 * GUTTER + SIGN), ...omitted]),
      ];
  const error =
    row.result?.failed === true
      ? [
          div()
            .w_full()
            .p(GAP)
            .child(well(env, `${row.id}-error`, { lines: row.result.text.split("\n"), failed: true, part: "output" })),
        ]
      : [];
  return v_flex()
    .id(`edit-${row.id}`)
    .w_full()
    .rounded(CARD_RADIUS)
    .border(1)
    .border_color(env.palette.get("border"))
    .bg(env.palette.get("raised"))
    .overflow_hidden()
    .child(editHeader(env, row, tints))
    .children(body)
    .children(error);
}
