---
type: Issue
title: The chat answers what Pi asks
description: A question of Pi's ask_user_question extension shows no card in the chat, so the person has to go back to the terminal to answer it.
status: open
timestamp: 2026-12-29T13:41:21Z
---

## 0116. The chat answers what Pi asks

A Pi with the extension `@juicesharp/rpiv-ask-user-question` asks the person through its tool `ask_user_question`: one to several questions, each with its options and a row for the person's own words. The chat shows no card for it. It says "Answer in the terminal." and sends nothing while Pi waits, so the person has to turn the chat back into the terminal. The owner met it on 2026-12-29. The cause is a part that was never written: Pi's adapter names no reader of requests (`src/plugins/agents/src/adapters/harnesses/pi.ts`), and Claude Code's is the only one there is.

### Scope

- In: the questions of that extension, drawn and answered in the chat's request card: one question, several with their review, one option or several, the person's own words, and Esc.
- In: Pi. The agents of its format get the reader only where a capture shows the same dialog.
- Kept: the card as it is drawn for Claude Code; the rule that nothing is installed in the agent and no key goes out unless its screen still shows the request answered.
- Out: the extension's notes, and its key that folds the dialog; a question whose options carry a preview, which the extension draws beside them; the dialogs other extensions of Pi draw; what oh-my-pi asks, which [issue 0106](0106-every-agent-herdr-knows-gets-a-chat-and-its-usage.md) holds.

### Decision

- 2026-12-17 (owner, in [issue 0038](0038-chat-view-beside-a-running-agent-read-from-its-transcript.md)) what an agent asks is shown in the chat and answered from it, in Pi and OpenCode as in Claude Code.

### Acceptance

- A1: a question of one option shows its text, its options with their descriptions and the row for own words; a press on an option answers it and Pi goes on.
- A2: a question of several options takes the ticks chosen, whatever was ticked before, and moves on.
- A3: with several questions the card says which one is shown and which are answered, goes back and forth, and shows the review, whose two options answer it.
- A4: the person's own words reach Pi whole, with a digit, an accent and a line break in them.
- A5: a dialog that is folded, has its notes open, is cut by a small terminal or is drawn in another language gives no card, and the chat says to answer in the terminal as now. No key goes out.

### Plan

The screens in `src/agents/pi/tests/fixtures/ask/` were captured on 2026-12-29 from version 2.16.0 of the extension in Pi 1.12.0, in a container with no network, on a terminal of 200 columns. They show what differs from Claude Code: the review takes arrows and Enter and no digit; the tab shown is told by its color alone, so it is found by the question's text in the open call; and the row for own words loses its words while it has the highlight.

- S1: the reader and the keys for one question, one option or several, and own words (A1, A2, A4, A5) | files: src/agents/pi/src/, src/agents/pi/tests/, src/plugins/agents/src/adapters/harnesses/pi.ts | after: none | proof: `node --test src/agents/pi/tests/request.test.ts`
- S2: several questions and their review (A3) | files: src/agents/pi/src/, src/agents/pi/tests/ | after: S1 | proof: the same file
- S3: the card answers a real Pi in the harness, on a narrow terminal too (A1, A2, A3, A4) | files: test/agents/ | after: S2
