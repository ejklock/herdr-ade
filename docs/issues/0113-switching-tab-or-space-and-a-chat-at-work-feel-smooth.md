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
- 2026-12-29 (owner) after the measures, the first opening of a chat is changed first: its header and input card stand in their place from the first draw, and only the conversation comes in after. Not taken: the cost of the marks that move first; the cost of an agent that writes first.
- 2026-12-29 (owner) the list of sub-agents stays under the input card, so in a chat that has one the card moves up as the conversation comes in, by the height of the list. Not taken: the list between the messages and the card; the list only while a sub-agent works.

### Measures

Taken on 2026-12-29 with `HERDR_APP_BENCH` in Herdr 0.1.21 on Linux, in a container, on main at f5b0bf58, with `herdr-app do tab.select` and `space.select`. Three Claude Code chats of 61 turns on this computer, a window of 1440 by 1700, three rounds of eight switches or of eight seconds. The times are of frames, scripts included.

| Moment | Frame time in each round | Draws |
| --- | --- | --- |
| Switch of tab, chat to chat | 182, 180 and 182 ms a switch | 10 to 12 |
| Switch of tab, chat and terminal | 108, 113 and 102 ms a switch | 7 to 8 |
| Switch of space, chat to chat | 174, 178 and 220 ms a switch | 10 |
| Chat at rest | 40, 31 and 31 ms a second | 2 to 4 |
| Agent at work, nothing written | 196, 350 and 194 ms a second | 20 to 23 |
| Agent at work, four lines a second | 427, 354 and 370 ms a second | 18 to 24 |

- A chat shown before is whole in the first shot after a switch, 70 to 175 ms after the command, after minutes hidden too. The draws that follow change nothing on the screen.
- A chat shown for the first time since its code was loaded is built in steps for 0.5 to 1 s, shots included: an empty pane, "Finding the conversation…" in its middle, the header and the input card with no conversation, then the conversation.
- With the agent of another tab at work, a chat at rest costs 170 ms a second, and 35 with no pulse nor spinner in the window. Without the spinners alone nothing changes: any one mark that moves has Herdr draw the whole window about 22 times a second.
- A conversation of 301 turns costs a switch between chat and terminal 126 ms, against 101 for one of 61.
- Not measured: an agent on another machine, whose first reading also waits for the network, and macOS.

### Acceptance

- A1: on coming back to a chat, each value of its usage strip stands until it is read again; no column goes for a value not read yet, for any agent whose usage is shown. A terminal that is in another session by then shows nothing of the one before.
- A2: the frame times of a switch of tab, a switch of space and a chat whose agent writes are recorded, with the command, the Herdr version, the run count and the spread.
- A3: from the first draw of a chat that finds its conversation, its header and its input card stand where they stay; only the messages come in after, and under the card the list of sub-agents where there is one, which moves the card up by its height. What is typed meanwhile is kept, and nothing is sent before the conversation is known.

### Plan

- S1: the watch of a chat that comes back goes on from the snapshot on show (A1) | files: src/plugins/agents/src/reader/read.ts, src/plugins/agents/src/usage/, src/plugins/agents/src/adapters/ | after: none | done | proof: `node --test 'src/plugins/agents/tests/usage/*.test.ts' 'src/plugins/agents/tests/reader/*.test.ts'`; not seen in the app yet
- S2: the two moments measured in the app (A2) | files: none | after: none | done | proof: the measures above
- S3: the header and the input card stand while the conversation is being found (A3) | files: src/plugins/agents/src/ui/conversation/, src/plugins/agents/src/ui/composer/ | after: S2 | done | proof: `node --test 'src/plugins/agents/tests/ui/**/*.test.ts'`, and shots of nine first openings in the app before and after; an agent on another machine and macOS not seen
