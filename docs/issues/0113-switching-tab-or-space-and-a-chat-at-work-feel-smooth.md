---
type: Issue
title: Switching tab or space and a chat at work feel smooth
description: The two moments the owner still feels slow or abrupt are measured in the app, and what they cost or build again for nothing is cut.
status: in-progress
timestamp: 2026-12-29T13:19:09Z
---

## 0113. Switching tab or space and a chat at work feel smooth

The owner still feels the app slow or abrupt in two moments: switching tab or space, and the chat while its agent works. Example, 2026-12-29: on coming back to a chat, the columns of its usage strip went and came back one by one, because the new watch of the terminal published what it had read so far over the whole snapshot on show.

### Scope

- In: a measure of the two moments in the app, what each costs, and the changes the measure points to.
- In: values and parts of a screen that are built again on a switch when only a value changed.
- Out: Files, Git, the diff and the search; easing between states in the plugins that have none, which is the next front.
- Not yet specified: which changes follow the measure, asked about with its numbers.

### Decision

- 2026-12-29 (owner) the order of the three fronts is performance, then a more fluid look, then scheduled tasks ([issue 0112](0112-a-person-can-schedule-a-task-an-agent-runs-on-its-own.md)). Not taken: scheduled tasks first; scheduled tasks in parallel.
- 2026-12-29 (owner) the moments measured first are the switch of tab or space and the chat while its agent works. Not taken: Files, Git, the diff and the search; the whole app.

### Acceptance

- A1: on coming back to a chat, each value of its usage strip stands until it is read again; no column goes for a value not read yet, for any agent whose usage is shown. A terminal that is in another session by then shows nothing of the one before.
- A2: the frame times of a switch of tab, a switch of space and a chat whose agent writes are recorded, with the command, the Herdr version, the run count and the spread.

### Plan

- S1: the watch of a chat that comes back goes on from the snapshot on show (A1) | files: src/plugins/agents/src/reader/read.ts, src/plugins/agents/src/usage/, src/plugins/agents/src/adapters/ | after: none | done | proof: `node --test 'src/plugins/agents/tests/usage/*.test.ts' 'src/plugins/agents/tests/reader/*.test.ts'`; not seen in the app yet
- S2: the two moments measured in the app (A2) | files: none | after: none
