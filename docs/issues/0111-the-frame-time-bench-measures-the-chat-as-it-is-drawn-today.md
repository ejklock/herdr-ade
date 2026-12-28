---
type: Issue
title: The frame-time bench measures the chat as it is drawn today
description: The bench never ends, on main too, because it waits for every turn to be drawn and the chat draws only those near the screen.
status: open
timestamp: 2026-12-28T15:21:27Z
---

## 0111. The frame-time bench measures the chat as it is drawn today

## The frame-time bench measures the chat as it is drawn today

`src/plugins/agents/tests/ui/conversation/frame-time.bench.ts` gives up after two minutes with "the conversation was not drawn in time", on `main` (f9307fca) as on any branch. It waits until the scroll area holds more children than the conversation has turns, and since the chat draws only the turns near the screen (4623b58d) that never comes. So a change that makes the chat slower to draw has no measure. The cause is read from the code; the failure was run.

### Scope

- In: when the bench takes the conversation as drawn, and one reading on `main` to compare with.
- Out: making the chat faster; measuring in the real app.

### Decision

None yet.

### Acceptance

- A1: `node src/plugins/agents/tests/ui/conversation/frame-time.bench.ts --turns 2000 --frames 60` ends with its JSON line.
- A2: a delay put on purpose in the drawing of a row near the screen shows in that line.

### Plan

- S1: the bench waits for the end of the conversation to be drawn (A1, A2) | files: src/plugins/agents/tests/ui/conversation/frame-time.bench.ts | after: none | proof: the command of A1, with and without the delay
