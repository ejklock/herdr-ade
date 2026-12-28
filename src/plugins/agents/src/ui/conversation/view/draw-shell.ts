// Draws a shell block as a terminal shows it, black in every theme: the command after a dim "$ ", colored by its syntax
// with the theme's bright ANSI colors lightened until they read on the black, broken before its top-level &&, ||, |
// and ; when it does not fit the block; then what it printed, light, or in the blocked color when it failed, over a
// "… +N lines" that shows the rest. A button at the right copies the command as it ran, and one all it
// printed. The agent's sh, bash,
// shell, zsh and console fences draw in the same block.
import { div } from "gpui-kit";
import type { Element } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import {
  SHELL_BLACK,
  SHELL_DIM_BASE,
  SHELL_TEXT,
  SHELL_TOKEN_THEME_KEYS,
  type Color,
  type Palette,
} from "@herdr-ade/look";
import { commandOutputLines, type CallContent, type Disclosure, type ToolCallRow } from "#chat-view/rows.ts";
import {
  consoleLines,
  legibleOn,
  lineWidth,
  shellLines,
  shellTokens,
  type ShellToken,
  type ShellTokenKind,
} from "#chat-view/shell-syntax.ts";
import { COPY_MARK, copyMark, type Copied, type CopyEnv } from "./copy-mark.ts";
import { scrollBox } from "#ui/conversation/view/scroll-box.ts";
import type { BlockScrolls } from "#ui/blocks/view/block-view.ts";

/** The prompt, the comments and the "…": the text at half strength. */
const SHELL_DIM: Color = legibleOn(SHELL_BLACK, SHELL_DIM_BASE);

/** The theme's color each kind of token takes; a kind left out is drawn in the block's text color. */
const SYNTAX: Partial<Record<ShellTokenKind, string>> = SHELL_TOKEN_THEME_KEYS;

const CODE_TEXT = 12;
/** A character's width in the code font, as a share of its size. */
const CHARACTER_WIDTH = 0.6;
const RADIUS = 8;
const PAD_X = 12;
const PAD_Y = 8;
const STACK = 2;
const GAP = 8;
const OUTPUT_MAX_HEIGHT = 240;
const PROMPT = "$ ";
/** The fewest columns a command breaks for, however narrow the block. */
const MIN_COLUMNS = 20;

/** What the block needs from the view: the colors, the code font, the column's width and the rows kept open. */
export type ShellDrawEnv = CopyEnv & {
  palette: Palette;
  /** The font for code; empty for the app's own. */
  mono: string;
  /** The conversation column's width, in pixels. */
  column: number;
  disclosure: Disclosure;
  /** Where the call's input and output are scrolled, which its own view keeps; none for a call drawn in place. */
  scrolls?: BlockScrolls | undefined;
  toggle(row: { id: string; defaultOpen: boolean }): void;
};

/** What a fence's block needs of it: it holds nothing that opens. */
type FenceDrawEnv = CopyEnv & Pick<ShellDrawEnv, "palette" | "mono" | "column">;

/** A command as it ran, or what stands for one whose text was left out for its size. */
export type ShellCommand = { text: string; leftOut: boolean };

/**
 * What a command printed: its lines, all of it as the button copies it (undefined for nothing to copy), whether it
 * failed, and how many more lines show once "… +N lines" is pressed.
 */
export type ShellOutput = {
  lines: readonly string[];
  whole: (() => string) | undefined;
  failed: boolean;
  fold: { id: string; defaultOpen: boolean };
  more: number;
};

/** A run of text in the code font, on one line, in a color of its own. */
function code(env: Pick<ShellDrawEnv, "mono">, text: string, color: Color): Element {
  const run = div().text_size(CODE_TEXT).text_color(color).whitespace_nowrap().child(text);
  return env.mono === "" ? run : run.font_family(env.mono);
}

/** The theme's colors made legible on the black, by name, kept for as long as the draw that made the palette. */
const legible = new WeakMap<Palette, Map<string, Color>>();

/** A theme color made legible on the black, worked out once per palette: a long conversation asks for it thousands of times. */
function onBlack(palette: Palette, name: string): Color {
  const known = legible.get(palette) ?? new Map<string, Color>();
  legible.set(palette, known);
  const color = known.get(name) ?? legibleOn(SHELL_BLACK, palette.get(name));
  known.set(name, color);
  return color;
}

/** The color a token takes on the black: its kind's theme color made legible, the dim gray for a comment. */
function tokenColor(palette: Palette, kind: ShellTokenKind): Color {
  if (kind === "comment") return SHELL_DIM;
  const name = SYNTAX[kind];
  return name === undefined ? SHELL_TEXT : onBlack(palette, name);
}

/**
 * How many characters of code fit in a width.
 *
 * @param {number} room - The width, in pixels.
 * @returns {number} The characters, 20 at least.
 */
export const charactersIn = (room: number): number =>
  Math.max(MIN_COLUMNS, Math.floor(room / (CODE_TEXT * CHARACTER_WIDTH)));

/** How many characters fit on a line of a block whose sides sit `inset` pixels in from the column's. */
function columnsFor(env: Pick<ShellDrawEnv, "column">, inset: number): number {
  const room = env.column - inset - 2 * PAD_X - COPY_MARK - GAP - PROMPT.length * CODE_TEXT * CHARACTER_WIDTH;
  return charactersIn(room);
}

/** A run of a line's text in one color. */
type Run = { text: string; color: Color };

/** Characters that may take two columns, so a line's length says less than its width: from Hangul on, emoji included. */
const WIDE = /[\u1100-\uffff]/;

/**
 * The runs a line is drawn in: each blank with the run before it, and neighbors of one color together when the line fits.
 * A line too wide, or whose characters may be, keeps a run per token, since it wraps between runs.
 */
function lineRuns(palette: Palette, tokens: readonly ShellToken[], prompt: string, columns: number): Run[] {
  const fits = lineWidth(tokens) <= columns && !tokens.some(({ text }) => WIDE.test(text));
  const runs: Run[] = prompt === "" ? [] : [{ text: prompt, color: SHELL_DIM }];
  for (const { kind, text } of tokens) {
    const last = runs.at(-1);
    const color = tokenColor(palette, kind);
    if (last !== undefined && (kind === "space" || (fits && color === last.color))) last.text += text;
    else runs.push({ text, color });
  }
  return runs;
}

/**
 * A line of a command: its runs in their colors, wrapped when too wide. The line holds the font and the block's text
 * color, which its runs inherit, so a run in that color is only its text: each call to the kit costs in a long
 * conversation.
 */
function codeLine(env: Pick<ShellDrawEnv, "mono">, runs: readonly Run[]): Element {
  const line = h_flex()
    .w_full()
    .flex_wrap()
    .items_start()
    .gap(0)
    .text_size(CODE_TEXT)
    .text_color(SHELL_TEXT)
    .whitespace_nowrap()
    .children(runs.map(({ text, color }) => (color === SHELL_TEXT ? text : div().text_color(color).child(text))));
  return env.mono === "" ? line : line.font_family(env.mono);
}

/** A command's lines, colored and broken to fit, the first after the prompt when `prompt` is set. */
function commandLines(
  env: Pick<ShellDrawEnv, "palette" | "mono" | "column">,
  command: string,
  inset: number,
  prompt: string,
): Element[] {
  const columns = columnsFor(env, inset);
  return shellLines(shellTokens(command), columns).map((line, index) =>
    codeLine(env, lineRuns(env.palette, line, index === 0 ? prompt : " ".repeat(prompt.length), columns)),
  );
}

/** What stands in the block with its copy button at its right end. */
const besideMark = (held: Element, mark: Element): Element =>
  h_flex().w_full().items_start().gap(GAP).child(held.flex_1().min_w(0)).child(mark);

/** The black box: the code beside the button that copies it, when there is one, then whatever comes under it. */
function block(
  env: CopyEnv,
  id: string,
  copied: Omit<Copied, "color"> | undefined,
  code: Element[],
  under: Element[],
): Element {
  const held = v_flex().gap(STACK).children(code);
  return v_flex()
    .id(id)
    .w_full()
    .rounded(RADIUS)
    .bg(SHELL_BLACK)
    .px(PAD_X)
    .py(PAD_Y)
    .gap(STACK)
    .overflow_x_hidden()
    .child(copied === undefined ? held : besideMark(held, copyMark(env, id, { ...copied, color: SHELL_TEXT })))
    .children(under);
}

/** "… +N lines" inside the block, pressed once to show the rest; nothing when there is no rest or it shows. */
function shellMore(env: ShellDrawEnv, output: ShellOutput): Element[] {
  if (output.more === 0 || env.disclosure.isOpen(output.fold)) return [];
  const label = `+${output.more} ${output.more === 1 ? "line" : "lines"}`;
  return [
    h_flex()
      .id(`${output.fold.id}-toggle`)
      .gap(STACK * 2)
      .cursor_pointer()
      .on_click(() => env.toggle(output.fold))
      .child(code(env, "…", SHELL_DIM))
      .child(code(env, label, onBlack(env.palette, "accent"))),
  ];
}

/** What the command printed, wrapped, scrolling past a height, beside the button that copies it, and the toggle that shows the rest. */
function outputLines(env: ShellDrawEnv, id: string, output: ShellOutput): Element[] {
  const color = output.failed ? onBlack(env.palette, "blocked") : SHELL_TEXT;
  const lines = scrollBox(
    `${id}-output`,
    v_flex()
      .gap(0)
      .children(output.lines.map((line) => code(env, line, color).whitespace_normal())),
    { most: OUTPUT_MAX_HEIGHT, scroll: env.scrolls?.output },
  );
  if (output.lines.length === 0) return shellMore(env, output);
  const { whole } = output;
  const mark =
    whole === undefined
      ? lines
      : besideMark(lines, copyMark(env, `${id}-output`, { what: "output", text: whole, color: SHELL_TEXT }));
  return [mark, ...shellMore(env, output)];
}

/**
 * A shell tool's call in its black block: the command after the prompt, colored and broken to fit, then its output.
 *
 * @param {ShellDrawEnv} env - The colors, the code font, the column's width and the rows kept open.
 * @param {string} id - The block's id, unique in the conversation.
 * @param {ShellCommand} command - The command as it ran; the copy button copies it, unless its text was left out.
 * @param {ShellOutput | undefined} output - What it printed; undefined while it runs.
 * @param {number} inset - How far the block's sides sit in from the column's, in pixels.
 * @returns {Element} The block.
 */
export function commandBlock(
  env: ShellDrawEnv,
  id: string,
  { text: command, leftOut }: ShellCommand,
  output: ShellOutput | undefined,
  inset: number,
): Element {
  return block(
    env,
    id,
    leftOut ? undefined : { what: "command", text: () => command },
    commandLines(env, command, inset, PROMPT),
    output === undefined ? [] : outputLines(env, id, output),
  );
}

/** The fold of what a call holds past its first few: the lines of its output or result, or its links. */
export const outputFold = (row: { id: string }): { id: string; defaultOpen: boolean } => ({
  id: `${row.id}#output`,
  defaultOpen: false,
});

/**
 * A shell tool's call in its black block: its command, then its first lines of output and "… +N lines", or its error
 * when it failed; the command alone while it runs.
 *
 * @param {ShellDrawEnv} env - The colors, the code font, the column's width and the rows kept open.
 * @param {ToolCallRow} row - The call and its result.
 * @param {Extract<CallContent, { kind: "command" }>} content - The command and its output's first lines and rest.
 * @param {number} inset - How far the block's sides sit in from the column's, in pixels.
 * @returns {Element} The block.
 */
export function shellCallBlock(
  env: ShellDrawEnv,
  row: ToolCallRow,
  content: Extract<CallContent, { kind: "command" }>,
  inset: number,
): Element {
  const fold = outputFold(row);
  const command = { text: content.command, leftOut: content.commandLeftOut === true };
  const { result } = row;
  const whole = result?.copies === true ? () => result.whole : undefined;
  const output: ShellOutput | undefined =
    result === undefined
      ? undefined
      : result.failed
        ? { lines: result.text.split("\n"), whole, failed: true, fold, more: 0 }
        : {
            lines: commandOutputLines(content, result, env.disclosure.isOpen(fold)),
            whole,
            failed: false,
            fold,
            more: content.more,
          };
  return commandBlock(env, `${row.id}-shell`, command, output, inset);
}

/**
 * An sh, bash, shell, zsh or console fence of the agent's text in the black block: a script colored and broken to fit;
 * a console fence's prompt lines as commands after their prompt, its other lines as output.
 *
 * @param {FenceDrawEnv} env - The colors, the code font, the column's width and the copy buttons.
 * @param {string} id - The block's id, unique in the conversation.
 * @param {{ code: string; console: boolean }} fence - The fence's code and whether it is a console fence.
 * @returns {Element} The block; its copy button copies the script, or a console fence's commands when it has any. An empty
 *   fence has no button.
 */
export function fenceBlock(env: FenceDrawEnv, id: string, fence: { code: string; console: boolean }): Element {
  const script = fence.code === "" ? undefined : { what: "code", text: () => fence.code };
  if (!fence.console) {
    return block(env, id, script, commandLines(env, fence.code, 0, ""), []);
  }
  const lines = consoleLines(fence.code);
  const drawn = lines.flatMap((line) =>
    line.kind === "command"
      ? commandLines(env, line.text, 0, PROMPT)
      : [code(env, line.text, SHELL_TEXT).whitespace_normal()],
  );
  const commands = lines
    .filter((line) => line.kind === "command")
    .map((line) => line.text)
    .join("\n");
  return block(env, id, commands === "" ? script : { what: "commands", text: () => commands }, drawn, []);
}
