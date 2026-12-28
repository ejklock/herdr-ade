// Draws the conversation's cards look, chosen in Settings > Look beside the terminal's: a tool group is a rounded card
// whose header opens it, its calls inside under a line. Each call's line holds its kind's icon in a tile, its name in the
// app's font, what it acted on or says it does, its detail in a pill and, when a press on the line opens something, a
// chevron at its end. Under the name stand a command's black block, and in sunken wells the fields and result of any
// other call once opened, a program's first lines at once and a failed call's error; an opened call's links are small
// cards in columns. A change to a file is a card whose header holds its tile, its file and its counts, over the lines the
// terminal's look draws, on the background; the person's message is a bubble in the theme's accent color. The texts,
// folds and "… +N lines" are draw-tools.ts's, so both looks read the same rows. The card, its first line, the tile and
// the pill are also what `#ui/sub-agent/view/draw-subagents.ts` draws a sub-agent's row from in this look.
import { div } from "gpui-kit";
import type { Element } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { STATUS_PULSE, withAlpha, type Color, type Palette } from "@herdr-ade/look";
import type { SubAgentState } from "@herdr-ade/agent-port";
import {
  OPEN_VALUE_LEAST,
  besideFirstLine,
  callFold,
  changeCounts,
  changeLines,
  changeMark,
  codeUnder,
  editTints,
  fieldText,
  fileTarget,
  mono,
  opensUp,
  pressedToOpen,
  resultMark,
  showMore,
  shownClosed,
  type ToolDrawEnv,
} from "./draw-tools.ts";
import { outputFold, shellCallBlock } from "./draw-shell.ts";
import { linkCards } from "./draw-web.ts";
import { COPY_MARK } from "./copy-mark.ts";
import { icon } from "#ui/conversation/view/primitives.ts";
import {
  callResultLines,
  foldedResultLines,
  type CallContent,
  type CallLink,
  type EditRow,
  type FieldsContent,
  type ToolCallRow,
  type ToolResultRow,
} from "#chat-view/rows.ts";
import { scrollBox } from "#ui/conversation/view/scroll-box.ts";
import type { BlockScrolls } from "#ui/blocks/view/block-view.ts";

const CARD_RADIUS = 12;
const WELL_RADIUS = 8;
const WELL_PAD_X = 10;
const WELL_MARK_TOP = 8;
const BUBBLE_TAIL = 6;
const PAD_X = 12;
const GAP = 8;
const STACK = 6;
const OUTPUT_MAX_HEIGHT = 240;

const CARD_BORDER = 1;
/** The height of the header of a tool group, over its calls, and of a change, over its lines. */
export const CARD_HEADER_HEIGHT = 42;
/** The room at the sides of a card's first line. */
export const CARD_PAD_X = 14;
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
/** A pill's line height, as a multiple of its text size: the kit's button gives what it holds a lower one. */
const DETAIL_LINE_HEIGHT = 1.6;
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

/** Where what follows the tile starts on a card's first line, from the card's left. */
export const CARD_TITLE_LEFT = CARD_PAD_X + TILE + HEADER_GAP;

/**
 * The tint of what the pointer is over.
 *
 * @param {Palette} palette - The theme's colors.
 * @returns {Color} The raised color, partly seen through.
 */
export const hovered = (palette: Palette): Color => withAlpha(palette.get("raised"), HOVER_ALPHA);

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
 * A box as a card of this look: rounded, bordered and faintly filled with the raised color.
 *
 * @param {Palette} palette - The theme's colors.
 * @param {Element} box - What the card is made of.
 * @returns {Element} The box, as a card.
 */
export function inCard(palette: Palette, box: Element): Element {
  return box
    .rounded(CARD_RADIUS)
    .border(CARD_BORDER)
    .border_color(palette.get("border"))
    .bg(withAlpha(palette.get("raised"), CARD_FILL_ALPHA))
    .overflow_hidden();
}

/**
 * A card's first line: its tile and what follows it, at the middle of a row.
 *
 * @param {number} height - The row's height, in pixels.
 * @returns {Element} The row, still empty.
 */
export const cardLine = (height: number): Element =>
  h_flex().w_full().h(height).px(CARD_PAD_X).gap(HEADER_GAP).items_center();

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
      .px(CARD_PAD_X)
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
  return inCard(palette, v_flex().w_full()).child(fold(header, body));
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

/** How far a call is, by what came back of it. */
const stateOf = (result: ToolResultRow | undefined): SubAgentState => {
  if (result === undefined) return "running";
  return result.failed ? "failed" : "done";
};

/** A state as a tile and a pill show it: the fill behind, and the theme's color on it. */
function toneOf(palette: Palette, state: SubAgentState): { fill: Color; ink: string } {
  if (state === "done") return { fill: palette.get("raised"), ink: "muted" };
  const ink = state === "running" ? "working" : "blocked";
  return { fill: withAlpha(palette.get(ink), STATE_ALPHA), ink };
}

/**
 * An icon in its tile, both in a state's colors; the icon pulses while that state is running.
 *
 * @param {{ palette: Palette }} env - The theme's colors.
 * @param {SubAgentState} state - How far what the tile stands for is.
 * @param {{ name: string, id: string }} mark - The icon's name, and the id it is found by.
 * @returns {Element} The tile.
 */
export function stateTile(
  env: { palette: Palette },
  state: SubAgentState,
  { name, id }: { name: string; id: string },
): Element {
  const { fill, ink } = toneOf(env.palette, state);
  const mark = icon(env, name, ink, TILE_ICON).id(id);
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
      .child(state === "running" ? mark.loop("opacity", STATUS_PULSE) : mark)
  );
}

/**
 * A box as a round pill in a state's colors, which keeps its width and its one line.
 *
 * @param {{ palette: Palette }} env - The theme's colors.
 * @param {SubAgentState} state - How far what the pill speaks of is.
 * @param {Element} box - What holds the pill's words.
 * @returns {Element} The box, as a pill.
 */
export function inPill(env: { palette: Palette }, state: SubAgentState, box: Element): Element {
  const { fill, ink } = toneOf(env.palette, state);
  return box
    .flex_shrink_0()
    .px(DETAIL_PAD_X)
    .py(DETAIL_PAD_Y)
    .rounded_full()
    .bg(fill)
    .text_size(DETAIL_TEXT)
    .line_height(DETAIL_LINE_HEIGHT)
    .text_color(env.palette.get(ink))
    .whitespace_nowrap();
}

/** A call's icon in its tile: its kind's, or a crossed circle once it failed. */
function callTile(env: ToolDrawEnv, row: ToolCallRow): Element {
  const name = row.result?.failed === true ? "circle-x" : callIcon(row.content);
  return stateTile(env, stateOf(row.result), { name, id: `${row.id}-mark` });
}

/** A call's detail in a round pill, "running" for one that runs with none; nothing for any other call with none. */
function callPill(env: ToolDrawEnv, result: ToolResultRow | undefined, detail: string | undefined): Element[] {
  const said = detail ?? (result === undefined ? "running" : undefined);
  return said === undefined ? [] : [inPill(env, stateOf(result), div()).child(said)];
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
type WellContent = { lines: readonly string[]; failed: boolean; part: keyof BlockScrolls; mark?: Element[] };

/** The room a copy button takes at the right of a well's lines. */
const MARK_ROOM = COPY_MARK + GAP;

/** A sunken, rounded box of lines, which leaves its copy button's room at their right. */
function sunken(env: ToolDrawEnv, lines: Element[], marked: boolean): Element {
  return v_flex()
    .pl(WELL_PAD_X)
    .pr(marked ? WELL_PAD_X + MARK_ROOM : WELL_PAD_X)
    .py(GAP)
    .gap(0)
    .rounded(WELL_RADIUS)
    .bg(env.palette.get("background"))
    .border(1)
    .border_color(env.palette.get("border"))
    .children(lines);
}

/** A well with its copy button at its top right, which stays there while the well scrolls. */
const withMark = (area: Element, mark: Element): Element =>
  area.child(div().absolute().top(WELL_MARK_TOP).right(WELL_PAD_X).child(mark));

/**
 * Lines in a sunken, rounded well, each wrapped when it is wider than the well, scrolling past a height, with the button
 * that copies them when they have one.
 */
function well(env: ToolDrawEnv, id: string, { lines, failed, part, mark = [] }: WellContent): Element {
  const column = sunken(
    env,
    lines.map((line) => mono(env, line, failed ? "blocked" : "muted").whitespace_normal()),
    mark.length > 0,
  );
  const area = scrollBox(id, column, { most: OUTPUT_MAX_HEIGHT, scroll: env.scrolls?.[part] });
  return mark.reduce(withMark, area);
}

/** What a call answered, in a well with the button that copies all of it. */
const resultWell = (env: ToolDrawEnv, id: string, result: ToolResultRow, lines: readonly string[]): Element =>
  well(env, `${id}-${result.failed ? "error" : "result"}`, {
    lines,
    failed: result.failed,
    part: "output",
    mark: resultMark(env, id, result),
  });

/** A failed call's error in a well under its line; nothing for a call that ran well or still runs. */
const failure = (env: ToolDrawEnv, id: string, result: ToolResultRow | undefined): Element[] =>
  result?.failed === true ? [resultWell(env, id, result, result.text.split("\n"))] : [];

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
    return lines.length === 0 ? given : [...given, resultWell(env, row.id, result, lines)];
  }
  if (!open || hidesResult === true) return given;
  const fold = outputFold(row);
  const { lines, more } = foldedResultLines(result, env.disclosure.isOpen(fold));
  if (lines.length === 0) return given;
  return [...given, resultWell(env, row.id, result, lines), ...showMore(env, fold, more, WELL_PAD_X)];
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
    box: { lines: (lines, more) => [sunken(env, [...lines, ...more], true)], marked: withMark },
    indent: 0,
    inset: CARD_INSET + 2 * (WELL_PAD_X + 1) + MARK_ROOM,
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
        .children(callBody(failure(env, row.id, row.result)));
    }
    case "fields":
      return column.children(fieldsCall(env, row, content));
  }
}

/**
 * A change's header: its tile (the pen, a crossed circle once it failed), "Update", the folder muted and the file, cut at
 * the right, the counts and the button that copies its new text.
 */
function editHeader(env: ToolDrawEnv, row: EditRow, tints: ReturnType<typeof editTints>): Element {
  const name = row.result?.failed === true ? "circle-x" : "square-pen";
  return cardLine(CARD_HEADER_HEIGHT)
    .child(stateTile(env, stateOf(row.result), { name, id: `${row.id}-mark` }))
    .child(mono(env, row.title).flex_shrink_0().font_semibold())
    .child(
      h_flex()
        .flex_1()
        .min_w(0)
        .overflow_x_hidden()
        .gap(0)
        .children(fileTarget(env, row.folder, row.file)),
    )
    .child(changeCounts(env, row, tints).flex_shrink_0())
    .children(changeMark(env, row));
}

/**
 * A change to a file in the cards look, drawn open: a card with its header and, under a line, its first lines on the
 * background, the rest behind "… +N lines".
 *
 * @param {ToolDrawEnv} env - The colors, the code font and the rows kept open.
 * @param {EditRow} row - The change: the file, the counts, the numbered lines and the result.
 * @returns {Element} The card; the count of the lines left out, and the error of a failed change, inside it.
 */
export function drawCardsEdit(env: ToolDrawEnv, row: EditRow): Element {
  const tints = editTints(env);
  const lines = changeLines(env, tints, row);
  // A change with no line to show is its header alone, with no line under it.
  const body =
    lines.length === 0
      ? []
      : [
          v_flex()
            .w_full()
            .py(STACK)
            .bg(env.palette.get("background"))
            .border_t(CARD_BORDER)
            .border_color(env.palette.get("border"))
            .children(lines),
        ];
  const error = failure(env, row.id, row.result).map((held) => div().w_full().p(GAP).child(held));
  return inCard(env.palette, v_flex().id(`edit-${row.id}`).w_full())
    .child(editHeader(env, row, tints))
    .children(body)
    .children(error);
}
