// The button that copies a part of the conversation no selection reaches: a command, what a call answered, the new text
// of a change, a block of code. It says it copied by a check in place of its icon, for the time the root program keeps
// it. It holds no state of its own: the view passes in which button was pressed last.
import { div, svg } from "gpui-kit";
import type { Element } from "gpui-kit";
import type { Color } from "@herdr-ade/look";

/** What the buttons ask of the view. */
export type CopyEnv = {
  /** The id of the button pressed last, for as long as it says so; undefined for none. */
  readonly copied: string | undefined;
  /** A button copied its text. */
  copy(id: string): void;
};

/** What a button copies: its words for it, the text, made when it is pressed, and the color of its icon. */
export type Copied = { readonly what: string; readonly text: () => string; readonly color: Color };

const ICON = 13;
/** The room around the icon that takes the press too. */
const REACH = 2;
const RESTING = 0.6;
/** The width of a button. */
export const COPY_MARK = ICON + 2 * REACH;

/**
 * The button that copies a text.
 *
 * @param {CopyEnv} env - Which button was pressed last, and what a press tells.
 * @param {string} of - The id of what it copies, unique in the conversation.
 * @param {Copied} copied - What it copies.
 * @returns {Element} The button; a check, for a moment, once it copied.
 */
export function copyMark(env: CopyEnv, of: string, { what, text, color }: Copied): Element {
  const id = `${of}-copy`;
  const done = env.copied === id;
  return div()
    .id(id)
    .flex_shrink_0()
    .p(REACH)
    .cursor_pointer()
    .opacity(done ? 1 : RESTING)
    .hover((style) => style.opacity(1))
    .tooltip(done ? "Copied" : `Copy ${what}`)
    .on_click((_event, cx) => {
      cx.write_to_clipboard(text());
      env.copy(id);
    })
    .child(
      svg(`mods/chat-view/${done ? "check" : "copy"}.svg`)
        .size(ICON)
        .text_color(color),
    );
}

/**
 * Which button of a block was pressed last, for the stamp a block is drawn again by.
 *
 * @param {CopyEnv} env - Which button was pressed last.
 * @param {string} block - What the ids of the block's buttons start with.
 * @returns {string} The button's id; empty while it is none of the block's.
 */
export const copiedIn = ({ copied }: CopyEnv, block: string): string =>
  copied?.startsWith(block) === true ? copied : "";
