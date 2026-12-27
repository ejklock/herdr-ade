// The conversations a person chooses from: a row for each, with its title, when it last changed and what the person last
// asked there, which tells apart two of one title. It holds nothing and says only which row was pressed.
import { div } from "gpui-kit";
import type { Element } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import type { Palette } from "@herdr-ade/look";
import type { Candidate } from "#bind/choice.ts";
import { stampOf } from "#chat-view/when.ts";
import { SPACE } from "#ui/conversation/view/primitives.ts";

const ROW_HEIGHT = 56;
const ROW_GAP = 6;
const ROW_RADIUS = 11;
const TITLE_TEXT = 14;
const DETAIL_TEXT = 12;
const SCROLLBAR_ROOM = 10;
/** Six rows and a part of the seventh, which says that there are more. */
const LIST_MAX_HEIGHT = 6.5 * (ROW_HEIGHT + ROW_GAP);

const UNNAMED = "Unnamed conversation";
const NOTHING_ASKED = "No messages yet";

/** What the rows are drawn with: the colors, the time it is and what a press on a row does. */
export type ChoicesEnv = {
  readonly palette: Palette;
  readonly now: number;
  readonly choose: (sessionId: string) => void;
};

/** One line of what the person wrote: a message can hold many. */
const inOneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

function choiceRow({ palette, now, choose }: ChoicesEnv, { sessionId, title, updatedAt, asked }: Candidate): Element {
  const name = title ?? UNNAMED;
  const when = stampOf(updatedAt, now);
  const said = asked === undefined ? NOTHING_ASKED : inOneLine(asked);
  const line = (text: string, size: number, color: string): Element =>
    div().min_w(0).truncate().text_size(size).text_color(palette.get(color)).child(text);
  return Button.new(`chat-choice-${sessionId}`)
    .w_full()
    .h(ROW_HEIGHT)
    .flex_shrink_0()
    .flex()
    .flex_col()
    .justify_center()
    .gap(SPACE.hair)
    .px(SPACE.medium)
    .rounded(ROW_RADIUS)
    .border(1)
    .border_color(palette.get("border"))
    .bg(palette.get("background"))
    .cursor_pointer()
    .hover((style) => style.bg(palette.get("hover")))
    .accessibility_label(`${name}, ${when}, ${said}`)
    .on_click(() => choose(sessionId))
    .child(
      h_flex()
        .w_full()
        .gap(SPACE.medium)
        .items_center()
        .child(line(name, TITLE_TEXT, "foreground").flex_1().font_medium())
        .child(div().flex_shrink_0().text_size(DETAIL_TEXT).text_color(palette.get("muted")).child(when)),
    )
    .child(line(said, DETAIL_TEXT, "muted").w_full());
}

/**
 * Draws the conversations to choose from, in an area that scrolls once they are more than it holds. Its height is set and
 * not only limited: under `max_h` alone Herdr 0.1.21 measures the content as tall as the area, and nothing moves it.
 *
 * @param {ChoicesEnv} env - The colors, the time and the press.
 * @param {readonly Candidate[]} candidates - The conversations, in the order drawn.
 * @returns {Element[]} The area; nothing when there is no conversation.
 */
export function drawChoices(env: ChoicesEnv, candidates: readonly Candidate[]): Element[] {
  if (candidates.length === 0) return [];
  const whole = candidates.length * (ROW_HEIGHT + ROW_GAP) - ROW_GAP;
  return [
    v_flex()
      .id("chat-choices")
      .w_full()
      .h(Math.min(whole, LIST_MAX_HEIGHT))
      .flex_shrink_0()
      .pr(whole > LIST_MAX_HEIGHT ? SCROLLBAR_ROOM : 0)
      .gap(ROW_GAP)
      .overflow_y_scrollbar()
      .children(candidates.map((candidate) => choiceRow(env, candidate))),
  ];
}
