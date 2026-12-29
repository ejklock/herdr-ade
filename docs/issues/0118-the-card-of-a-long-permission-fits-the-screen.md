---
type: Issue
title: The card of a long permission fits the screen
description: A permission of Claude Code for a long command scrolls inside its card, so the options stay on the screen, and the card reads without the terminal's bars.
status: open
timestamp: 2026-12-29T14:32:50Z
---

## 0118. The card of a long permission fits the screen

A permission of Claude Code for a long command drew a card taller than the window: the command had no height limit, so the options to allow or refuse it were below the edge and could not be reached. The owner saw it on 2026-12-29. The same screen, captured from Claude Code 2.1.358, showed three more defects of the card: each line of the command kept the bar `│` of the terminal, a line wider than the card was cut, and the warnings ran into the question. That version also shows the time left before it refuses the request by itself. The card took each second of it for another request, so an answer could be refused as given to a request that had changed.

### Scope

- In: the card of a permission of Claude Code, whatever the length of its command.
- Kept: the command is shown whole, by scrolling.

### Acceptance

- A1: a command past the height limit scrolls inside its block, and the options under it stay on the screen.
- A2: the command is shown without the terminal's bar and with its own indent; a line wider than the card wraps.
- A3: each warning has a line of its own above the question.
- A4: the request stays the same one while the time left runs.

### Plan

- S1: the reader and the card (A1 to A4) | files: src/agents/claude-code/src/request.ts, src/plugins/agents/src/ui/request/view/draw-request.ts and their tests | after: none | proof: the reader's tests on the captured screen and the card's tests, red before and green after
- S2: the card of a long command seen in the app harness (A1, A2) | files: test/agents/ | after: S1
