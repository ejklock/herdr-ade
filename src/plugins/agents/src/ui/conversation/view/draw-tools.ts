// Draws tool calls the way the agent's terminal draws them: a round mark and the tool's name, monospace lines, what came
// back under the name, and what the call came to at the right end of its line, "running" while it runs. A command is its
// mark and "<tool> <command>" with what was said of it muted after the name, its exit status at the right and its first
// lines of output, wrapped, over a "… +N lines" that shows the rest once pressed. A read is its file name after its muted
// folder, a search its pattern, each with its detail at the right. A call of any other tool is its name and its main
// field, with a chevron beside it when a press on that line opens its other fields, its result's first lines and a long
// main field, all of it wrapped beside the name; a name too long for the line is cut so that the chevron stays in sight.
// Its error shows at once. A web search and a page read say what came back at the right and open to their links too. A
// call that ran a program shows its first lines under its line, at once, over a "… +N lines" of their own.
// A change to a file is its "Update <folder>/<file> +A −R" line over its diff: one gutter of line numbers (the old file's
// for a kept or removed line, the new file's for an added one), the - or + mark, the lines and their changed words on the
// quiet colors of the look package's `diffTints`. A line cut at the right edge ends in "…".
import { div } from "gpui-kit";
import type { Element } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import {
  diffTints,
  STATUS_PULSE,
  SYNTAX_THEME_KEYS,
  TOOL_RAN_THEME_KEY,
  type ChangeTint,
  type DiffTints,
  type Palette,
} from "@herdr-ade/look";
import { outputFold, shellCallBlock, charactersIn } from "./draw-shell.ts";
import { linkLines } from "./draw-web.ts";
import { COPY_MARK, copyMark, type Copied, type CopyEnv } from "./copy-mark.ts";
import {
  callResultLines,
  foldedResultLines,
  holdsText,
  type CallCode,
  type CallField,
  type CallLink,
  type DiffLineRow,
  type Disclosure,
  type EditRow,
  type FieldsContent,
  type ToolCallRow,
  type ToolResultRow,
} from "#chat-view/rows.ts";
import { programLines, type ProgramRun } from "#chat-view/program-syntax.ts";
import { icon } from "#ui/conversation/view/primitives.ts";
import { scrollBox } from "#ui/conversation/view/scroll-box.ts";
import type { BlockScrolls } from "#ui/blocks/view/block-view.ts";

/** What the drawing of a tool call needs from the view: the colors, the font for code, and the rows it keeps open. */
export type ToolDrawEnv = CopyEnv & {
  palette: Palette;
  /** The font for code and tool output; empty for the app's own. */
  mono: string;
  /** The conversation column's width, in pixels, which a command's block breaks its lines to. */
  column: number;
  disclosure: Disclosure;
  /** Where the call's input and output are scrolled, which its own view keeps; none for a call drawn in place. */
  scrolls?: BlockScrolls | undefined;
  toggle(row: { id: string; defaultOpen: boolean }): void;
};

/** The size of a tool's name line, and of a group's title. */
export const TOOL_TEXT = 13;
const LINE_TEXT = 12;
const GAP = 9;
const STACK = 2;
/**
 * The mark before a tool's name: a circle where the "⏺" of the code font drew its own, measured on a shot of the window. The
 * box is as wide as that character, and the circle stands 1 pixel in from its left and 1 above the middle of the line.
 */
const MARK = { dot: 8, box: 11, left: 1, below: 2 } as const;
/** How far a call's output, and a picture its result returned, sit in from the call's line. */
export const INDENT = MARK.box + GAP;
/** The width of a line's number, room for five digits with what stands after them, and of its mark. */
const GUTTER = 42;
const GUTTER_PAD = 6;
const SIGN = 14;
/** The room between a change's first line and its diff. */
const HUNK_PAD = 4;
const WORD_RADIUS = 3;
const OUTPUT_MAX_HEIGHT = 240;
/** How far a command's block sits in from the conversation's column: the call's indent in the column, then its own. */
const TERMINAL_INSET = 22 + INDENT;
/** The line height of a diff's lines, as a multiple of the text size. */
const DIFF_LINE_HEIGHT = 1.7;

const CHEVRON = 12;
/**
 * The longest main value taken to fit on its call's line: the kit does not tell the width of a pane, and about this many
 * characters fit beside a tool's name in one 420 pixels wide. A longer one opens to be read whole.
 */
const MAIN_FITS = 40;
/** The most characters of a main value that a closed line draws, with "…" after them. */
const LINE_SHOWN = 200;
/** The least width of an open call's wrapped value, in pixels, which a long name is cut to leave. */
export const OPEN_VALUE_LEAST = 120;

/** A run of monospace text in the env's code font, on one line. */
export function mono(env: ToolDrawEnv, text: string, color = "foreground"): Element {
  const line = div().text_size(LINE_TEXT).text_color(env.palette.get(color)).whitespace_nowrap().child(text);
  return env.mono === "" ? line : line.font_family(env.mono);
}

/** Monospace text that ends in "…" when the space left is too narrow for it. */
const clipped = (env: ToolDrawEnv, text: string, color = "foreground"): Element =>
  mono(env, text, color).min_w(0).truncate();

/** "+N lines", the count after the "…" of something cut; of another noun, "+N links". */
const moreLines = (count: number, noun = "line"): string => `+${count} ${count === 1 ? noun : `${noun}s`}`;

/**
 * The mark before a tool's name: the theme's terminal green, its blocked color for a failure, pulsing while the call runs. It
 * is a box with a background and nothing in it, which Herdr can fade without drawing the conversation again; a "⏺" is text.
 */
function mark(env: ToolDrawEnv, id: string, result: ToolResultRow | undefined): Element {
  const color = result === undefined ? "working" : result.failed ? "blocked" : TOOL_RAN_THEME_KEY;
  const dot = div().id(`${id}-mark`).size(MARK.dot).flex_shrink_0().rounded_full().bg(env.palette.get(color));
  return h_flex()
    .w(MARK.box)
    .pl(MARK.left)
    .pb(MARK.below)
    .flex_shrink_0()
    .child(result === undefined ? dot.loop("opacity", STATUS_PULSE) : dot);
}

/** What a call came to, at the right end of its line: "running" while it runs, else its detail; nothing when it has none. */
function cameTo(env: ToolDrawEnv, result: ToolResultRow | undefined, detail: string | undefined): Element[] {
  if (result === undefined) return [mono(env, detail ?? "running", "working")];
  return detail === undefined ? [] : [mono(env, detail, result.failed ? "blocked" : "dim")];
}

/** The first line of a call, after its mark: its name in bold, what it acted on, cut at the right edge, and a detail at the right. */
function nameLine(
  env: ToolDrawEnv,
  row: { id: string; result: ToolResultRow | undefined },
  name: string,
  target: Element[],
  detail: Element[],
): Element {
  return h_flex()
    .w_full()
    .items_center()
    .gap(GAP)
    .child(mark(env, row.id, row.result))
    .child(mono(env, name).flex_shrink_0().font_bold())
    .child(h_flex().flex_1().min_w(0).overflow_x_hidden().gap(0).children(target))
    .children(detail.map((element) => element.flex_shrink_0()));
}

/** What came back, under the call's name: lines of text, each wrapped when it is wider than the space. */
function resultLines(env: ToolDrawEnv, lines: readonly string[], failed: boolean): Element {
  return v_flex()
    .w_full()
    .pl(INDENT)
    .gap(0)
    .children(lines.map((line) => mono(env, line, failed ? "blocked" : "muted").whitespace_normal()));
}

/** The button that copies one of a call's parts, in the color of what stands beside a line. */
export const markOf = (env: ToolDrawEnv, of: string, copied: Omit<Copied, "color">): Element =>
  copyMark(env, of, { ...copied, color: env.palette.get("muted") });

/**
 * The button that copies all of a call's result.
 *
 * @param {ToolDrawEnv} env - The colors and the button pressed last.
 * @param {string} id - The call's id.
 * @param {ToolResultRow} result - The call's outcome.
 * @returns {Element[]} The button; none for a result with no text.
 */
export const resultMark = (env: ToolDrawEnv, id: string, result: ToolResultRow): Element[] =>
  holdsText(result.text)
    ? [markOf(env, `${id}-result`, { what: result.failed ? "error" : "result", text: () => result.whole })]
    : [];

/** What stands under a call's line, with its copy button at its right end. */
const besideMark = (held: Element, mark: Element[]): Element =>
  h_flex().w_full().items_start().gap(GAP).child(held.flex_1().min_w(0)).children(mark);

/** A failed call's error under its line; nothing for a call that ran well or still runs. */
const failure = (env: ToolDrawEnv, id: string, result: ToolResultRow | undefined): Element[] =>
  result?.failed === true
    ? [besideMark(resultLines(env, result.text.split("\n"), true), resultMark(env, id, result))]
    : [];

/**
 * "… +N lines" under the first lines of something long, pressed once to show the rest; it is gone once the rest shows.
 *
 * @param {ToolDrawEnv} env - The colors, the code font and the rows kept open.
 * @param {{ id: string; defaultOpen: boolean }} fold - The row that keeps whether the rest shows.
 * @param {number} count - How many lines are hidden.
 * @param {number} indent - How far the button sits in, in pixels.
 * @param {string} [noun="line"] - What the hidden ones are.
 * @returns {Element[]} The button while the rest is hidden; nothing when there is no rest or it shows.
 */
export function showMore(
  env: ToolDrawEnv,
  fold: { id: string; defaultOpen: boolean },
  count: number,
  indent: number,
  noun = "line",
): Element[] {
  if (count === 0 || env.disclosure.isOpen(fold)) return [];
  return [
    h_flex()
      .id(`${fold.id}-toggle`)
      .pl(indent)
      .gap(STACK * 2)
      .cursor_pointer()
      .on_click(() => env.toggle(fold))
      .child(mono(env, "…", "dim"))
      .child(mono(env, moreLines(count, noun), "accent")),
  ];
}

/** The fold of what a call's line opens to: its other fields and its result. */
export const callFold = (row: { id: string }): { id: string; defaultOpen: boolean } => ({
  id: `${row.id}#call`,
  defaultOpen: false,
});

/**
 * Whether a call's line opens to anything: other fields, a main value too long for the line, links, a program, whose
 * lines then wrap, or the text of a result, unless it is hidden or the call failed, which shows it without a press.
 *
 * @param {ToolCallRow} row - The call and its result.
 * @param {FieldsContent} content - What its line holds and what it opens to.
 * @returns {boolean} True when a press on the line would show something.
 */
export const opensUp = ({ result }: ToolCallRow, content: FieldsContent): boolean =>
  content.fields.length > 0 ||
  content.links !== undefined ||
  content.code !== undefined ||
  (content.main?.length ?? 0) > MAIN_FITS ||
  (content.hidesResult !== true && result !== undefined && !result.failed && holdsText(result.text));

/**
 * The links of a call that was opened, over "… +N links" while some are hidden.
 *
 * @param {ToolDrawEnv} env - The colors, the code font and the rows kept open.
 * @param {ToolCallRow} row - The call.
 * @param {{ links: readonly CallLink[] | undefined, box: (lines: Element[]) => Element, indent: number }} drawn - The
 *   call's links, the box for their lines, and how far the count sits in, in pixels.
 * @returns {Element[]} The box and the count; nothing for a call with no links.
 */
function linksUnder(
  env: ToolDrawEnv,
  row: ToolCallRow,
  {
    links,
    box,
    indent,
  }: { links: readonly CallLink[] | undefined; box: (lines: Element[]) => Element; indent: number },
): Element[] {
  if (links === undefined) return [];
  const fold = outputFold(row);
  const run = (text: string, color: string): Element => mono(env, text, color);
  const { lines, more } = linkLines(links, { id: row.id, open: env.disclosure.isOpen(fold), run });
  return [box(lines), ...showMore(env, fold, more, indent, "link")];
}

/** What a closed line draws of a long text: its first characters, with "…" after them. */
export const shownClosed = (text: string): string =>
  text.length > LINE_SHOWN ? `${text.slice(0, LINE_SHOWN)}…` : text;

/** A main value on its line: its start, cut at the right edge, while closed; all of it, wrapped, once open. */
function mainValue(env: ToolDrawEnv, main: string, open: boolean): Element {
  if (open) return mono(env, main, "muted").min_w(0).whitespace_normal();
  return clipped(env, shownClosed(main), "muted");
}

/** The fold of a program's lines past its first ones. */
export const codeFold = (row: { id: string }): { id: string; defaultOpen: boolean } => ({
  id: `${row.id}#code`,
  defaultOpen: false,
});

/** How many columns of the code font a character takes: two from Hangul on, emoji included. */
const columnsOf = (character: string): number => (character >= "\u1100" ? 2 : 1);

/** What a closed call draws of a line of code: all of it when it fits in `columns`, else its start with "…" after it. */
function shownRuns(runs: readonly ProgramRun[], columns: number): readonly ProgramRun[] {
  let taken = 0;
  /** Where the line is cut if it turns out too wide: the run, and the end of the last character that leaves room for "…". */
  let cut = { run: 0, end: 0 };
  for (const [run, { text }] of runs.entries()) {
    let end = 0;
    for (const character of text) {
      taken += columnsOf(character);
      end += character.length;
      if (taken < columns) cut = { run, end };
      if (taken > columns)
        return runs
          .slice(0, cut.run + 1)
          .map((held, index) => (index === cut.run ? { ...held, text: `${held.text.slice(0, cut.end)}…` } : held));
    }
  }
  return runs;
}

/**
 * A line of a program in its syntax colors: cut to `columns` while its call is closed, since the kit writes "…" only
 * where the last run meets the edge; wrapped once it is open. The line holds the font and the text color, so that a plain
 * run is only its text: each call to the kit costs in a long program.
 */
function codeLine(env: ToolDrawEnv, runs: readonly ProgramRun[], open: boolean, columns: number): Element {
  // A blank line takes a space, which holds its height.
  const shown = runs.length === 0 ? [{ text: " ", color: undefined }] : open ? runs : shownRuns(runs, columns);
  const line = h_flex()
    .w_full()
    .min_w(0)
    .gap(0)
    .items_start()
    .text_size(LINE_TEXT)
    .text_color(env.palette.get("foreground"));
  const drawn = (open ? line.flex_wrap().whitespace_normal() : line.overflow_x_hidden().whitespace_nowrap()).children(
    shown.map(({ text, color }) => {
      // Only a box gives way to a line narrower than its text.
      const wide = open && text.length > columns;
      if (color === undefined) return wide ? div().min_w(0).child(text) : text;
      const run = div().text_color(env.palette.get(SYNTAX_THEME_KEYS[color])).child(text);
      return wide ? run.min_w(0) : run;
    }),
  );
  return env.mono === "" ? drawn : drawn.font_family(env.mono);
}

/** How a look boxes a program: its lines with the "… +N lines" button, and its copy button with the area that scrolls. */
type CodeBox = {
  /** What scrolls first, then what stands under it. */
  readonly lines: (lines: Element[], more: Element[]) => readonly [Element, ...Element[]];
  readonly marked: (area: Element, mark: Element) => Element;
};

/**
 * The lines of a call's program, in the look's box that scrolls past a height, with "… +N lines" while some are hidden.
 * Only the lines shown are drawn.
 *
 * @param {ToolDrawEnv} env - The colors, the code font and the rows kept open.
 * @param {ToolCallRow} row - The call.
 * @param {{ code: CallCode | undefined, open: boolean, box: CodeBox, indent: number, inset: number }} drawn - The call's
 *   program, whether the call is open, the look's box for the lines and the count, how far the count sits in, and how much
 *   narrower than the conversation's column the lines are, in pixels.
 * @returns {Element[]} The box and what stands under it; nothing for a call with no program.
 */
export function codeUnder(
  env: ToolDrawEnv,
  row: ToolCallRow,
  {
    code,
    open,
    box,
    indent,
    inset,
  }: { code: CallCode | undefined; open: boolean; box: CodeBox; indent: number; inset: number },
): Element[] {
  if (code === undefined) return [];
  const fold = codeFold(row);
  const lines = env.disclosure.isOpen(fold) ? [...code.head, ...code.rest] : code.head;
  const columns = Math.min(LINE_SHOWN + 1, charactersIn(env.column - inset));
  const [scrolled, ...under] = box.lines(
    programLines(lines).map((runs) => codeLine(env, runs, open, columns)),
    showMore(env, fold, code.more, indent),
  );
  const area = scrollBox(`${row.id}-code`, scrolled, { most: OUTPUT_MAX_HEIGHT, scroll: env.scrolls?.input });
  return [box.marked(area, markOf(env, `${row.id}-code`, { what: "code", text: () => code.whole })), ...under];
}

/**
 * A call's line as the press that opens and closes what it holds.
 *
 * @param {ToolDrawEnv} env - The rows kept open.
 * @param {ToolCallRow} row - The call.
 * @param {Element} line - The call's line.
 * @returns {Element} The line, taking the press.
 */
export function pressedToOpen(env: ToolDrawEnv, row: ToolCallRow, line: Element): Element {
  const fold = callFold(row);
  return line
    .id(`${fold.id}-toggle`)
    .cursor_pointer()
    .on_click(() => env.toggle(fold));
}

/**
 * A box as tall as one line of a call's text that holds `thing` at its middle, so that it stands beside the first line of a
 * value wrapped over several. The space in it takes no width and only gives the box that height.
 *
 * @param {ToolDrawEnv} env - The colors and the code font.
 * @param {Element} thing - What stands beside the line.
 * @returns {Element} The box.
 */
export const besideFirstLine = (env: ToolDrawEnv, thing: Element): Element =>
  h_flex().items_center().flex_shrink_0().child(mono(env, " ").w(0).overflow_hidden()).child(thing);

/** What the line of a call of fields holds. */
type FieldsLine = {
  /** The call's mark, before the name. */
  lead: Element;
  name: Element;
  main: string | undefined;
  /** What came back; none when there is nothing to say. */
  detail: Element[];
  opens: boolean;
  open: boolean;
};

/**
 * The line of a call of fields: mark, name, main value, a chevron right after it when the line opens, and its detail at
 * the right end. A name wider than the room left is cut with "…" and the chevron and the detail keep their width; open,
 * the mark, the name, the chevron and the detail stand beside the first line of the value.
 *
 * @param {ToolDrawEnv} env - The colors and the code font.
 * @param {FieldsLine} parts - The mark, the name, the main value, the detail and whether the line opens and stands open.
 * @returns {Element} The line.
 */
function fieldsLine(env: ToolDrawEnv, parts: FieldsLine): Element {
  const { lead, name, main, detail, opens, open } = parts;
  const wraps = open && main !== undefined;
  const side = (thing: Element): Element => (wraps ? besideFirstLine(env, thing) : thing);
  const arrow = icon(env, open ? "chevron-down" : "chevron-right", "dim", CHEVRON).flex_shrink_0();
  const chevron = opens ? [side(arrow)] : [];
  const line = h_flex().w_full();
  return (wraps ? line.items_start() : line.items_center())
    .gap(GAP)
    .child(side(lead))
    .child(name.min_w(0).truncate())
    .child(
      (wraps ? h_flex().items_start() : h_flex().items_center())
        .flex_1()
        .min_w(wraps ? OPEN_VALUE_LEAST : opens ? CHEVRON : 0)
        .gap(GAP)
        .overflow_x_hidden()
        .children(main === undefined ? [] : [mainValue(env, main, open)])
        .children(chevron),
    )
    .children(detail.map((said) => side(said.flex_shrink_0())));
}

/** A field as its line shows it: its name, then what it holds. */
export const fieldText = ({ name, value }: CallField): string => `${name} ${value}`;

/**
 * What a call of fields holds under its line. Open: its other fields, its links, then its result's first lines and
 * "… +N lines", unless its links say all the result holds. A failed call's error shows whether it is open or not.
 */
function fieldsAndResult(env: ToolDrawEnv, row: ToolCallRow, content: FieldsContent, open: boolean): Element[] {
  const { fields, links, hidesResult } = content;
  const indented = (lines: Element[]): Element => v_flex().w_full().pl(INDENT).gap(0).children(lines);
  const given = !open
    ? []
    : [
        ...(fields.length === 0
          ? []
          : [indented(fields.map((field) => mono(env, fieldText(field), "muted").whitespace_normal()))]),
        ...linksUnder(env, row, { links, box: indented, indent: INDENT }),
      ];
  const { result } = row;
  if (result === undefined) return given;
  if (result.failed) {
    const error = callResultLines(result);
    if (error.length === 0) return given;
    return [...given, besideMark(resultLines(env, error, true), resultMark(env, row.id, result))];
  }
  if (!open || hidesResult === true) return given;
  const fold = outputFold(row);
  const { lines, more } = foldedResultLines(result, env.disclosure.isOpen(fold));
  if (lines.length === 0) return given;
  const area = scrollBox(`${row.id}-output`, v_flex().child(resultLines(env, lines, false)), {
    most: OUTPUT_MAX_HEIGHT,
    scroll: env.scrolls?.output,
  });
  return [...given, besideMark(area, resultMark(env, row.id, result)), ...showMore(env, fold, more, INDENT)];
}

/** A call with no drawing of its own: its line with its main field, pressed to open what else it holds, over its program. */
function fieldsCall(env: ToolDrawEnv, row: ToolCallRow, content: FieldsContent): Element[] {
  const opens = opensUp(row, content);
  const open = opens && env.disclosure.isOpen(callFold(row));
  const line = fieldsLine(env, {
    lead: mark(env, row.id, row.result),
    name: mono(env, row.name).font_bold(),
    main: content.main,
    detail: cameTo(env, row.result, content.detail),
    opens,
    open,
  });
  const indented = (lines: Element[]): Element => v_flex().w_full().pl(INDENT).gap(0).children(lines);
  return [
    opens ? pressedToOpen(env, row, line) : line,
    ...codeUnder(env, row, {
      code: content.code,
      open,
      box: {
        lines: (lines, more) => [indented(lines), ...more],
        marked: (area, mark) => besideMark(area, [mark]),
      },
      indent: INDENT,
      inset: TERMINAL_INSET + GAP + COPY_MARK,
    }),
    ...fieldsAndResult(env, row, content, open),
  ];
}

/** A file's folder, muted, and its name: what a read or a change acted on. */
export const fileTarget = (env: ToolDrawEnv, folder: string, file: string): Element[] =>
  folder === "" ? [clipped(env, file)] : [clipped(env, folder, "muted"), clipped(env, file)];

/**
 * One call of a tool group, in the terminal's look.
 *
 * @param {ToolDrawEnv} env - The colors, the code font and the rows kept open.
 * @param {ToolCallRow} row - The call: its name, what it did and its result.
 * @returns {Element} The call's first line, and under it a command's output, a program's lines, the fields and result
 *   of a call that was opened, or a failure.
 */
export function drawToolCall(env: ToolDrawEnv, row: ToolCallRow): Element {
  const { content } = row;
  const column = v_flex().w_full().gap(STACK);
  switch (content.kind) {
    case "command": {
      const status = cameTo(env, row.result, content.status);
      const about = content.about === undefined ? [] : [clipped(env, shownClosed(content.about), "muted")];
      return column.child(nameLine(env, row, row.name, about, status)).child(
        h_flex()
          .w_full()
          .pl(INDENT)
          .child(shellCallBlock(env, row, content, TERMINAL_INSET)),
      );
    }
    case "line": {
      const detail = cameTo(env, row.result, content.detail);
      return column
        .child(nameLine(env, row, row.name, fileTarget(env, content.folder, content.target), detail))
        .children(failure(env, row.id, row.result));
    }
    case "fields":
      return column.children(fieldsCall(env, row, content));
  }
}

/**
 * The tint of a changed line; none for a line kept as it was.
 *
 * @param {DiffTints} tints - The colors of added and removed lines.
 * @param {DiffLineRow} line - The line.
 * @returns {ChangeTint | undefined} The removed or added tint, or undefined for a kept line.
 */
const tintOf = (tints: DiffTints, line: DiffLineRow): ChangeTint | undefined =>
  line.op === "remove" ? tints.removed : line.op === "add" ? tints.added : undefined;

/**
 * The colors of a change's lines, mixed from the theme's background, text and terminal red and green.
 *
 * @param {ToolDrawEnv} env - The colors.
 * @returns {DiffTints} The tints of added and removed lines.
 */
export function editTints(env: ToolDrawEnv): DiffTints {
  const names = ["background", "foreground", "ansi1", "ansi2"] as const;
  return diffTints(Object.fromEntries(names.map((name) => [name, env.palette.get(name)])), "quiet");
}

/**
 * A changed line's text as runs in the code font, its changed words on the tint's word color; the last run gives way
 * to the edge and ends in "…", the runs before it keep their width.
 *
 * @param {ToolDrawEnv} env - The colors and the code font.
 * @param {ChangeTint | undefined} tint - The line's tint; undefined for a kept line.
 * @param {DiffLineRow} line - The line.
 * @returns {Element[]} The runs, in order.
 */
function lineWords(env: ToolDrawEnv, tint: ChangeTint | undefined, line: DiffLineRow): Element[] {
  const last = line.segments.length - 1;
  return line.segments.map((segment, index) => {
    const run = tint === undefined ? mono(env, segment.text) : mono(env, segment.text).text_color(tint.text);
    const sized = index === last ? run.min_w(0).truncate() : run.flex_shrink_0();
    return segment.changed && tint !== undefined ? sized.bg(tint.word).rounded(WORD_RADIUS) : sized;
  });
}

function diffLine(env: ToolDrawEnv, tints: DiffTints, line: DiffLineRow): Element {
  const tint = tintOf(tints, line);
  const words = lineWords(env, tint, line);
  const row = h_flex()
    .w_full()
    .items_center()
    .line_height(DIFF_LINE_HEIGHT)
    .child(
      div()
        .w(GUTTER)
        .pr(GUTTER_PAD)
        .flex_none()
        .flex()
        .justify_end()
        .child(mono(env, line.number === undefined ? "" : String(line.number), "dim")),
    )
    .child(
      div()
        .w(SIGN)
        .flex_none()
        .child(mono(env, line.op === "remove" ? "-" : line.op === "add" ? "+" : " ")),
    )
    .child(h_flex().flex_1().min_w(0).overflow_x_hidden().children(words));
  return tint === undefined ? row : row.bg(tint.line);
}

/** Hunks as lines, a "⋮" between two of them. */
function hunkLines(env: ToolDrawEnv, tints: DiffTints, hunks: EditRow["hunks"]): Element[] {
  return hunks.flatMap((hunk, index) => [
    ...(index === 0
      ? []
      : [
          h_flex()
            .pl(GUTTER)
            .child(mono(env, "⋮", "dim")),
        ]),
    ...hunk.map((line) => diffLine(env, tints, line)),
  ]);
}

/**
 * What a change did, at the right of its line: "+A −R", or "no changes" for one that left the file as it was.
 *
 * @param {ToolDrawEnv} env - The colors and the code font.
 * @param {EditRow} row - The change.
 * @param {DiffTints} tints - The colors of added and removed lines.
 * @returns {Element} The counts.
 */
export function changeCounts(env: ToolDrawEnv, row: EditRow, tints: DiffTints): Element {
  const counts =
    row.hunks.length === 0 && row.added === 0 && row.removed === 0
      ? [mono(env, "no changes", "dim")]
      : [
          mono(env, `+${row.added}`).text_color(tints.added.accent),
          mono(env, `−${row.removed}`).text_color(tints.removed.accent),
        ];
  return h_flex().gap(GAP).children(counts);
}

/**
 * The button that copies the new text of a change.
 *
 * @param {ToolDrawEnv} env - The colors and the button pressed last.
 * @param {EditRow} row - The change.
 * @returns {Element[]} The button; none for a change that shows no kept or added line.
 */
export const changeMark = (env: ToolDrawEnv, row: EditRow): Element[] =>
  row.hunks.some((hunk) => hunk.some(({ op }) => op !== "remove"))
    ? [markOf(env, `${row.id}-change`, { what: "new text", text: () => row.newText })]
    : [];

/** The fold of a change's lines past its first ones. */
export const moreFold = (row: { id: string }): { id: string; defaultOpen: boolean } => ({
  id: `${row.id}#more`,
  defaultOpen: false,
});

/**
 * The lines of a change as both looks draw them: its hunks cut to their first lines until "… +N lines" under them is
 * pressed, then the count of the lines left out. A change with no line to show (an empty file made, a file written with
 * what it held) has none.
 *
 * @param {ToolDrawEnv} env - The colors, the code font and the rows kept open.
 * @param {DiffTints} tints - The colors of added and removed lines.
 * @param {EditRow} row - The change.
 * @returns {Element[]} The lines, the button and the count, in order.
 */
export function changeLines(env: ToolDrawEnv, tints: DiffTints, row: EditRow): Element[] {
  if (row.hunks.every((hunk) => hunk.length === 0)) return [];
  const fold = moreFold(row);
  const lines = hunkLines(env, tints, row.more > 0 && !env.disclosure.isOpen(fold) ? row.head : row.hunks);
  const omitted =
    row.omitted === 0
      ? []
      : [
          h_flex()
            .pl(GUTTER + SIGN)
            .child(mono(env, `… ${moreLines(row.omitted)}`, "dim")),
        ];
  return [...lines, ...showMore(env, fold, row.more, GUTTER + SIGN), ...omitted];
}

/**
 * A change to a file, drawn open: "Update <folder>/<file> +A −R" and its first lines, the rest behind "… +N lines".
 *
 * @param {ToolDrawEnv} env - The colors, the code font and the rows kept open.
 * @param {EditRow} row - The change: the file, the counts, the numbered lines and the result.
 * @returns {Element} The change's first line over the diff; the count of the lines left out, and the error of a failed change, under it.
 */
export function drawEdit(env: ToolDrawEnv, row: EditRow): Element {
  const tints = editTints(env);
  const lines = changeLines(env, tints, row);
  const body = lines.length === 0 ? [] : [v_flex().w_full().pt(HUNK_PAD).children(lines)];
  const detail = [changeCounts(env, row, tints), ...changeMark(env, row)];
  return v_flex()
    .id(`edit-${row.id}`)
    .w_full()
    .gap(STACK)
    .child(nameLine(env, row, row.title, fileTarget(env, row.folder, row.file), detail))
    .children(body)
    .children(failure(env, row.id, row.result));
}
