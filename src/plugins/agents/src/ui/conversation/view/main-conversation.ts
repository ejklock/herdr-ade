// The main conversation: the agent's header, its turns in a scroll area that follows the newest row, the input area and the
// list of sub-agents.
import { div } from "gpui-kit";
import type { Element } from "gpui-kit";
import { v_flex } from "gpui-base";
import { shownOf } from "#chat-view/pending.ts";
import type { SessionState } from "#chat-view/session.ts";
import { listedSubAgents } from "#chat-view/subagent-lines.ts";
import {
  drawChoose,
  drawChosen,
  drawHeader,
  drawLatest,
  drawMessageArea,
  drawNotice,
  drawSearch,
  quietLine,
  SIDE_PADDING,
} from "#ui/conversation/view/chrome.ts";
import { drawPending } from "#ui/conversation/view/draw.ts";
import { inputArea, queuedArea } from "#ui/conversation/view/input-area.ts";
import { SPACE } from "#ui/conversation/view/primitives.ts";
import {
  chromeEnv,
  drawNearTurns,
  inputParts,
  subAgentEnv,
  subAgentListView,
  turnItems,
  turnsEnv,
  type ChatDraw,
} from "#ui/conversation/view/turns.ts";
import { conversationEndSpacer } from "#ui/pill/running-pill.ts";
import { drawPill } from "#ui/pill/view/draw-pill.ts";
import { drawSubAgentList } from "#ui/sub-agent/view/draw-subagents.ts";

/** What stands where turns would be while a conversation has none. */
export const EMPTY_CONVERSATION = "No messages yet";

type Conversation = Extract<SessionState, { kind: "conversation" }>;

/** What a conversation with no turns shows in their place, one row a line, and the way to choose one where there is. */
const emptyRows = (draw: ChatDraw, { emptyHint, choice }: Conversation): Element[] => [
  quietLine(draw.palette, EMPTY_CONVERSATION),
  ...(emptyHint === undefined ? [] : [quietLine(draw.palette, emptyHint)]),
  ...(choice === "offered" ? [drawChoose(chromeEnv(draw))] : []),
];

/**
 * Forgets the terminal's messages that the conversation drawn holds, and those of a session this copy saw left after
 * they were sent. Only the draw of the main conversation does it: the messages are shared by every copy of the chat on
 * the terminal, and a copy that only reads them may still show a session the others have left.
 */
function settlePending({ handles: { between, composer } }: ChatDraw, view: Conversation): void {
  const terminal = between.terminal();
  if (terminal !== undefined) composer.forgetAndClaimPending(terminal, shownOf(view));
}

/** The turns and, after them, the messages sent that the conversation does not hold yet, in the main scroll area. */
function turnsArea(draw: ChatDraw, view: Conversation): Element {
  const { model, handles } = draw;
  const near = handles.areas.main.near;
  const rows = handles.rows.mainRows(view.turns, model.app.options);
  const parts = handles.areas.mainParts(model.scroll, turnItems(draw, rows));
  const env = turnsEnv(draw, { entering: model.scroll.entering, near });
  const turns = drawNearTurns(env, rows, parts);
  model.scroll.pending.forEach((message) => turns.push(drawPending(env, message)));
  handles.frame.area = "main";
  settlePending(draw, view);
  const content: Element[] = turns.length === 0 ? emptyRows(draw, view) : turns;
  handles.areas.placeMain(model.scroll, content.length, handles.blocks.whole);
  // The margin under the last row is part of the marker, not a padding of the area: showing the marker is then the end.
  const marker = conversationEndSpacer(SPACE.section) + SPACE.medium;
  return handles.areas.main.drawn({
    id: "chat-scroll",
    whole: handles.blocks.whole,
    rows: content,
    column: (shown) =>
      v_flex()
        .items_center()
        .px(SIDE_PADDING)
        .pt(SPACE.large)
        .gap(SPACE.section)
        .children([...shown])
        .child(div().id("chat-bottom").w_full().h(marker).flex_shrink_0()),
  });
}

/**
 * Draws the frame of the main conversation while it is being found: the header and the input card where they stay once it
 * is there, so that only its messages come in after.
 *
 * @param {ChatDraw} draw - The draw.
 * @returns {Element} The header, the empty message area, the messages queued and the input card.
 */
export function drawConversationSearch(draw: ChatDraw): Element {
  const { model, palette, width, chat } = draw;
  const { keyboard, rowPress } = draw.handles;
  const input = inputParts(draw);
  return v_flex()
    .size_full()
    .child(drawHeader(chromeEnv(draw), chat))
    .child(drawMessageArea(drawSearch(palette, model.search?.told === true), { rowPress, focus: keyboard.rows }))
    .children(queuedArea(input, model, undefined, { palette, width }))
    .children(inputArea(input, model, undefined, { palette, width }));
}

/**
 * Draws the main conversation.
 *
 * @param {ChatDraw} draw - The draw.
 * @param {Conversation} view - The conversation.
 * @returns {Element} The header, the conversation and what stands under it.
 */
export function drawMainConversation(draw: ChatDraw, view: Conversation): Element {
  const { model, palette, width, chat } = draw;
  const { areas, frame, keyboard, rowPress } = draw.handles;
  const chrome = chromeEnv(draw);
  const input = inputParts(draw);
  const area = turnsArea(draw, view);
  const listed = listedSubAgents(view.turns);
  return v_flex()
    .size_full()
    .child(drawHeader(chrome, chat))
    .children(view.choice === "made" ? [drawChosen(chrome)] : [])
    .children(view.notice === undefined ? [] : [drawNotice(palette, view.notice)])
    .child(
      drawMessageArea(area, { rowPress, focus: keyboard.rows })
        // Heard here once the area moved: the turns that came near the screen are then in the very next frame, where the
        // chat's next look, up to 100 ms away, would leave a fast scroll on a space for a moment.
        .on_scroll_wheel((_event, cx) => {
          if (areas.nearDue(frame)) cx.notify();
        })
        .child(drawLatest(chrome, model))
        .children(drawPill(palette, model.pill.mark, { column: width, sidePadding: SIDE_PADDING })),
    )
    .children(queuedArea(input, model, view, { palette, width }))
    .children(inputArea(input, model, view, { palette, width }))
    .children(drawSubAgentList(subAgentEnv(draw), listed, subAgentListView(draw, listed, undefined)));
}
