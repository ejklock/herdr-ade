---
type: Issue
title: Text of the chat is selected and copied like in any other app
description: The copy key does nothing on text selected in the chat, because the click gives the keyboard to the message field; it is fixed, messages become selectable and the rest gets copy buttons.
status: in-progress
timestamp: 2026-12-28T14:39:10Z
---

## 0110. Text of the chat is selected and copied like in any other app

## Text of the chat is selected and copied like in any other app

In the chat, a person selects text of an answer and the copy key does nothing. The selection is drawn, but the clipboard keeps what it had. Measured on 2026-12-28 in Herdr 0.1.21 on Linux, in the harness's container, on commit f9307fca.

The cause, proved by removing one line of the installed mod: a click anywhere in the chat asks for the keyboard (`clicked` in `src/plugins/agents/src/ui/conversation/view.ts`), so the message field takes the focus after each selection, and Herdr's field with nothing selected takes the copy key and does nothing with it. Without that line the same drags copied one line, two answers with a change between them, and a block of code.

| What was tried | Today |
|---|---|
| Copy key on a selected line, on two answers, on a block of code | nothing is copied |
| Selecting a person's message, a change, a tool's result, a command | not possible, and a drag over them skips them |
| A new turn arrives while text is selected | the selection is gone, with its text still on screen |
| A block of code that is no shell command | no copy button; a shell block has one |

### Scope

- In: copying what is selected in the chat, keeping the selection while the conversation grows, selecting the person's messages, and a copy button on a command, a tool's result, a change and every block of code that is in no list and no quote.
- Kept: a click in the chat still gives the keyboard to the message field, so Esc and typing reach it.
- Out: selecting inside a command, a result or a change; copying at the release of the mouse; the time a drag takes; selection in terminals and in the editor, which are Herdr's own.

### Acceptance

- A1: the copy key puts the selected text on the clipboard, on one line, over several answers and in a block of code, whether or not the message field had the keyboard, and when the drag began beside a text.
- A2: a click that selects nothing still gives the message field the keyboard.
- A3: a selection stays while new lines and new turns arrive, as long as its text is still drawn.
- A4: a person's message is selected and copied as it was written, and Markdown marks in it show as typed.
- A5: a copy button puts on the clipboard the whole command, the whole result the chat holds, the new text of a change, or the whole block of code, and says it was copied; what the chat does not hold whole has no button.

### Plan

- S1: the copy key copies what is selected, and a click that selects nothing gives the message field the keyboard (A1, A2) | files: src/plugins/agents/src/ui/conversation/, src/plugins/agents/src/adapters/keyboard.ts, src/plugins/agents/src/roles/conversation.ts, its tests | after: none | proof: passed 2026-12-28, `node --test src/plugins/agents/tests/ui/conversation/selection-keyboard.test.ts`, and the drags, clicks and copies of the Measured section run in Herdr 0.1.21 on Linux, alone and beside a terminal
- S2: a selection outlives a new turn (A3) | files: src/plugins/agents/src/ui/conversation/ | after: S1 | proof: passed 2026-12-28, `node --test src/plugins/agents/tests/ui/conversation/selection-stays.test.ts`, and in Herdr 0.1.21 on Linux a selection copied after new turns, after each line of a running turn and once out of sight; without the id of the message area, which came with S1, it is gone
- S3: a person's message can be selected (A4) | files: src/plugins/agents/src/chat-view/typed-text.ts, src/plugins/agents/src/ui/conversation/view/draw.ts | after: S1 | proof: passed 2026-12-28, `node --test src/plugins/agents/tests/chat-view/typed-text.test.ts src/plugins/agents/tests/ui/conversation/person-message.test.ts`, and in Herdr 0.1.21 on Linux a message of eight lines with every kind of Markdown mark, drawn as typed in both looks and copied byte for byte
- S4: a copy button on every block of code, a command, a result and a change (A5) | files: src/plugins/agents/src/ui/conversation/, src/plugins/agents/src/chat-view/, src/agents/port/src/conversation.ts, src/agents/kit/src/tool-views.ts | after: S3, and the "Cards" and "Terminal" slices of issue 0109, which redraw the same lines | proof: passed 2026-12-28, `node --test src/plugins/agents/tests/ui/conversation/copy-marks.test.ts`, and in Herdr 0.1.21 on Linux the clipboard read after a press on a command, its output, a result of 700 lines, a change, a new file and two blocks of code, with shots of both looks at two widths
- S5: the blocks of an answer are cut as Markdown reads them, no button copies a part or the agent's own words for nothing, and the "Cards" bubble is gray (A4, A5) | files: src/plugins/agents/src/chat-view/answer-parts.ts, src/plugins/agents/src/chat-view/rows.ts, src/plugins/agents/src/ui/conversation/view/ | after: S4 | proof: passed 2026-12-28, `node --test src/plugins/agents/tests/chat-view/answer-parts.test.ts`, the copy buttons' and the person's message's tests, and in Herdr 0.1.21 on Linux a Python block with fences in its docstring copied whole and a message selected and copied in the gray bubble
- S6: the bubble of a person's message is as wide as its text in a column that grew, as when a pane or the chat's width is made larger (A4) | files: src/plugins/agents/src/ui/conversation/view/draw.ts | after: S5 | proof: passed 2026-12-28, `node --test src/plugins/agents/tests/ui/conversation/person-message.test.ts`, and in Herdr 0.1.21 on Linux a window made narrow and wide again

### Measured


How long a frame takes while the pointer drags over text, main thread, before the graphics card (three runs each, 100 pointer moves a second, software graphics):

| Conversation | At rest | Dragging |
|---|---|---|
| 5 turns | 5 ms, 3 frames a second | 7 ms, 21 a second |
| over 100 turns | 6 ms, 1 a second | 8 to 11 ms, 31 to 49 a second |
| a long Markdown answer on screen | 6 ms, 1 a second | 9 to 12 ms, 34 to 44 a second |

The length of the conversation does not count, and the chat's own code takes 2 to 3 ms of each second: the time is Herdr's, which draws the window again at each move. The slowness the owner feels on a Mac is not reproduced here.

A drag that begins on a part that cannot be selected, such as a change, selected the answers under it but was not copied either, with the cause above removed. That the keyboard then has no holder in the chat is an inference.

### Decision

- 2026-12-28 (owner) the agent's answers and the person's messages can be selected; a command, a tool's result, a change and every block of code get a copy button instead. Not taken: everything selectable, which needs the one element of Herdr that takes a selection and would cost a change its tinted lines; only fixing the copy key.
- 2026-12-28 (owner) selected text is copied by the copy key alone, as in a browser. Not taken: copying when the mouse is released, as Herdr's terminals do; a setting for it.
- 2026-12-28 (owner) the slowness was the copy that failed, so no performance work: it is measured again only if it still bothers after the fix.
- 2026-12-28 (owner) a block of code inside a list's item or a quote has no copy button, and is selected and copied by the key: it stays part of its item. Not taken: cutting it out of the list, at the column's whole width, to give it the button.
- 2026-12-28 (owner) in the "Cards" look the person's message is in the gray bubble of the "Terminal" look, since the color Herdr draws over selected text cannot be changed by a mod and does not read on the blue one in a dark theme. This changes prototype B of [issue 0109](0109-each-tool-call-of-the-chat-says-what-it-did-in-one-line.md). Not taken: keeping the blue bubble.
