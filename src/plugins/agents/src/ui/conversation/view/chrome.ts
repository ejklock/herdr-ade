// The frame around the chat's content, as functions of the model: the root, which tells of the chat's size, its keys and the
// mouse going down and up on it; the message area of a conversation; what the chat says while it has no conversation to
// draw; the header over a conversation, with the way back to the terminal; and the Latest button over the rows.
import { div, svg } from "gpui-kit";
import type { Element, FocusHandle, MouseButtonEvent } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { ENTER, ENTER_RISE, STATUS_PULSE, type Palette } from "@herdr-ade/look";
import type { SessionState } from "#chat-view/session.ts";
import type { ChatState, Status } from "#chat-view/state.ts";
import type { ColumnWidth } from "#kernel/options.ts";
import type { Model, Msg } from "#ui/conversation/model.ts";
import { drawChoices, type ChoicesEnv } from "#ui/conversation/view/draw-choices.ts";
import type { RowPress } from "#ui/conversation/view/row-press.ts";
import { drawProgramIcon, type ProgramIcon } from "#ui/program-icon.ts";

/** The space between the chat's sides and what it draws. */
export const SIDE_PADDING = 16;
/** The height of the header over a conversation. */
export const HEADER_HEIGHT = 44;

const DOT = 7;
const BODY_TEXT = 14;
const LABEL_TEXT = 12;
const BUTTON_HEIGHT = 28;
const JUMP_HEIGHT = 32;
const JUMP_BOTTOM = 16;
const ROBOT: ProgramIcon = { path: "mods/chat-view/bot.svg", tint: true };
const FINDING_HEADLINE = "Finding the conversation…";

type Unlinked = Extract<ChatState, { kind: "unlinked" }>;

/** What the frame is drawn with: the colors and the way to send the program a press. */
export type ChromeEnv = { readonly palette: Palette; readonly send: (msg: Msg) => void };

/**
 * What the root tells: that the chat was given a size, a key pressed anywhere in it, the mouse going down anywhere in it
 * and its release anywhere in the window.
 */
export type RootEvents = {
  readonly sized: () => void;
  readonly keyDown: (keystroke: string) => void;
  readonly pressed: () => void;
  readonly released: (release: MouseButtonEvent) => void;
};

/**
 * The chat's root element, whose content rises into its place once the chat has entered.
 *
 * @param {Palette} palette - The theme's colors.
 * @param {Pick<Model, "entered">} model - Whether the content has entered.
 * @param {Element} content - What the chat shows.
 * @param {RootEvents} events - What is told of the root.
 * @returns {Element} The root.
 */
export function drawRoot(
  palette: Palette,
  { entered }: Pick<Model, "entered">,
  content: Element,
  events: RootEvents,
): Element {
  return v_flex()
    .id("chat-root")
    .size_full()
    .bg(palette.get("background"))
    .text_color(palette.get("foreground"))
    .on_size_change(() => events.sized())
    .on_key_down((event) => events.keyDown(event.keystroke))
    .on_mouse_down("left", () => events.pressed())
    .on_window_mouse_up("left", (release) => events.released(release))
    .child(
      v_flex()
        .id("chat-content")
        .flex_1()
        .min_h(0)
        .relative()
        .opacity(entered ? 1 : 0)
        .top(entered ? 0 : ENTER_RISE)
        .transition("opacity", ENTER)
        .transition("top", ENTER)
        .child(content),
    );
}

/** Where a press in the message area is remembered, and the handle the area holds the keyboard on. */
export type MessageAreaEnv = {
  readonly rowPress: Pick<RowPress, "down">;
  /** Undefined where what stands around the area holds the keyboard. */
  readonly focus: FocusHandle | undefined;
};

/**
 * The message area of a conversation, around the scroll area of its rows. The kit gives the handle it tracks the focus on
 * a press in it that lands beside a text, which takes the focus itself otherwise, so the copy key finds a holder in the
 * chat whatever the drag began on.
 *
 * Its id holds a selection: Herdr 0.1.21 names an element that hears events and has no id by its place in the draw, which a
 * new turn moves, and then takes every text in it as another one, with nothing selected.
 *
 * @param {Element} rows - The rows' scroll area.
 * @param {MessageAreaEnv} env - What hears a press, and the handle.
 * @returns {Element} The area, which takes what else stands over the rows as further children.
 */
export function drawMessageArea(rows: Element, { rowPress, focus }: MessageAreaEnv): Element {
  const area = v_flex()
    .id("chat-rows")
    .relative()
    .flex_1()
    .min_h(0)
    .on_mouse_down("left", (press) => rowPress.down(press))
    .child(rows);
  return focus === undefined ? area : area.track_focus(focus);
}

/**
 * What stands in the message area while the conversation is being found: nothing, or a line in its middle that says so.
 *
 * @param {Palette} palette - The theme's colors.
 * @param {boolean} told - Whether the search has gone on long enough to be said.
 * @returns {Element} What fills the area.
 */
export const drawSearch = (palette: Palette, told: boolean): Element =>
  v_flex()
    .size_full()
    .items_center()
    .justify_center()
    .children(told ? [quietLine(palette, FINDING_HEADLINE)] : []);

/** A line in the small, muted type: a hint, or what stands where rows would be. */
export const quietLine = (palette: Palette, text: string): Element =>
  div().text_size(LABEL_TEXT).text_color(palette.get("muted")).child(text);

/** What the chat says in place of a conversation: the session's own words, else those of the terminal's state. */
function wording(view: SessionState, chat: ChatState): { headline: string; hint: string | undefined } {
  switch (view.kind) {
    case "cant-tell":
    case "unsupported":
    case "failed":
    case "stopped":
    case "choosing":
      return { headline: view.text, hint: view.hint };
    case "finding":
      return { headline: FINDING_HEADLINE, hint: undefined };
    case "no-conversation":
    case "conversation":
      return { headline: chat.headline, hint: chat.kind === "unlinked" ? chat.hint : undefined };
  }
}

const choicesEnv = ({ palette, send }: ChromeEnv): ChoicesEnv => ({
  palette,
  now: Date.now(),
  choose: (sessionId) => send({ type: "choice", act: { type: "choose", sessionId } }),
});

/** The buttons under what the chat says: back to what a list was opened over, and to the terminal. */
const wayBack = (env: ChromeEnv, view: SessionState, chat: ChatState): Element[] => [
  ...(view.kind === "choosing" && view.back ? [choiceButton(env, "Back", { type: "close" })] : []),
  terminalButton(env, chat),
];

/**
 * What the chat says when there is no conversation to draw: the agent, a headline, a hint, the conversations to choose from
 * when there are, and the way back to the terminal.
 *
 * @param {ChromeEnv} env - The colors and the way to send a press.
 * @param {ColumnWidth} width - The chat column's largest width.
 * @param {SessionState} view - The state that has no conversation to draw.
 * @param {ChatState} chat - The terminal's agent.
 * @returns {Element} The message, in the middle of the chat.
 */
export function drawMessage(env: ChromeEnv, width: ColumnWidth, view: SessionState, chat: ChatState): Element {
  const { palette } = env;
  const rows: Element[] = [];
  if (chat.kind === "unlinked") rows.push(agentRow(chat, palette));
  const { headline, hint } = wording(view, chat);
  rows.push(div().text_size(BODY_TEXT).child(headline));
  if (hint !== undefined) rows.push(quietLine(palette, hint));
  if (view.kind === "choosing") rows.push(...drawChoices(choicesEnv(env), view.candidates));
  rows.push(
    h_flex()
      .mt(6)
      .gap(8)
      .children(wayBack(env, view, chat)),
  );
  return v_flex()
    .size_full()
    .items_center()
    .justify_center()
    .px(SIDE_PADDING)
    .child(v_flex().w_full().max_w(width).items_center().gap(10).children(rows));
}

/**
 * The header over the main conversation: the agent while no conversation is linked, and the way back to the terminal.
 *
 * @param {ChromeEnv} env - The colors and the way to send a press.
 * @param {ChatState} chat - The terminal's agent.
 * @returns {Element} The header.
 */
export function drawHeader(env: ChromeEnv, chat: ChatState): Element {
  const { palette } = env;
  return h_flex()
    .w_full()
    .h(HEADER_HEIGHT)
    .px(SIDE_PADDING)
    .flex_shrink_0()
    .items_center()
    .justify_between()
    .border_b(1)
    .border_color(palette.get("border"))
    .child(
      chat.kind === "unlinked"
        ? agentRow(chat, palette)
        : div().text_size(BODY_TEXT).font_medium().child("Conversation"),
    )
    .child(terminalButton(env, chat));
}

/** The line under the header with what the session warns of. */
export const drawNotice = (palette: Palette, notice: string): Element =>
  div().w_full().px(SIDE_PADDING).py(6).text_size(LABEL_TEXT).text_color(palette.get("blocked")).child(notice);

/** The line under the header of a conversation a person chose, with the way to choose another. */
export const drawChosen = (env: ChromeEnv): Element =>
  h_flex()
    .w_full()
    .px(SIDE_PADDING)
    .py(4)
    .flex_shrink_0()
    .items_center()
    .justify_between()
    .child(quietLine(env.palette, "You chose this conversation: the terminal does not say which one it shows."))
    .child(choiceButton(env, "Choose another", { type: "open" }));

/** The button that opens the list of conversations to choose from, over an empty one. */
export const drawChoose = (env: ChromeEnv): Element => choiceButton(env, "Choose a conversation", { type: "open" });

/**
 * The button that fades in once the person scrolled up and takes them back to the newest row.
 *
 * @param {ChromeEnv} env - The colors and the way to send a press.
 * @param {Pick<Model, "scroll">} model - Whether the person scrolled up.
 * @returns {Element} The button, clear and deaf to a press while they did not.
 */
export function drawLatest({ palette, send }: ChromeEnv, { scroll }: Pick<Model, "scroll">): Element {
  const visible = scroll.jump;
  return h_flex()
    .absolute()
    .bottom(JUMP_BOTTOM)
    .left_0()
    .right_0()
    .justify_center()
    .child(
      h_flex()
        .id("chat-jump")
        .h(JUMP_HEIGHT)
        .px(14)
        .gap(6)
        .items_center()
        .rounded_full()
        .bg(palette.get("raised"))
        .border(1)
        .border_color(palette.get("border"))
        .opacity(visible ? 1 : 0)
        .transition("opacity", ENTER)
        .when(visible, (button) =>
          button
            .cursor_pointer()
            .hover((style) => style.bg(palette.get("hover")))
            .on_click(() => send({ type: "scroll", msg: { type: "latest" } })),
        )
        .child(svg("mods/chat-view/arrow-down.svg").size(14).text_color(palette.get("muted")))
        .child(div().text_size(LABEL_TEXT).font_medium().child("Latest")),
    );
}

/** The agent's icon and name, with its status when it reports one; a robot stands for a program Herdr has no icon for. */
function agentRow({ status, program, icon }: Unlinked, palette: Palette): Element {
  const row = h_flex()
    .items_center()
    .gap(8)
    .child(drawProgramIcon(icon ?? ROBOT, 16, palette.get("muted")));
  if (status !== undefined) row.child(statusDot(status, palette));
  row.child(div().text_size(BODY_TEXT).font_medium().child(program));
  if (status !== undefined) row.child(div().text_size(LABEL_TEXT).text_color(palette.get("dim")).child(status));
  return row;
}

/** A working agent's dot pulses; any other status holds still. */
function statusDot(status: Status, palette: Palette): Element {
  const dot = div().id(`chat-status-${status}`).size(DOT).rounded_full().bg(palette.get(status));
  return status === "working" ? dot.loop("opacity", STATUS_PULSE) : dot;
}

/** The button that turns this chat pane back into its terminal. */
const terminalButton = ({ palette, send }: ChromeEnv, chat: ChatState): Element =>
  roundButton(palette, h_flex().id("chat-terminal"))
    .on_click(() => send({ type: "appEvent", msg: { type: "back" } }))
    .child(svg("mods/chat-view/square-terminal.svg").size(14).text_color(palette.get("muted")))
    .child(div().text_size(LABEL_TEXT).font_medium().child(chat.action));

/** A button that opens the list of conversations, or closes it. */
const choiceButton = ({ palette, send }: ChromeEnv, label: string, act: { type: "open" | "close" }): Element =>
  roundButton(palette, Button.new(`chat-choice-${act.type}`).flex().flex_row())
    .accessibility_label(label)
    .on_click(() => send({ type: "choice", act }))
    .child(div().text_size(LABEL_TEXT).font_medium().child(label));

/** The shape and colors of the chat's own buttons. */
const roundButton = <T extends Element>(palette: Palette, button: T): T =>
  button
    .h(BUTTON_HEIGHT)
    .px(12)
    .gap(6)
    .flex_shrink_0()
    .items_center()
    .rounded_full()
    .cursor_pointer()
    .bg(palette.get("raised"))
    .text_color(palette.get("foreground"))
    .hover((style) => style.bg(palette.get("hover")));
