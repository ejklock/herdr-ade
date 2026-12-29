---
type: Issue
title: Opening and closing a chat redraws the window less
description: What a chat writes as it is opened and closed goes together, so Herdr draws every block of the window fewer times.
status: closed
timestamp: 2026-12-29T18:05:20Z
---

## 0122. Opening and closing a chat redraws the window less

Turning a terminal into its chat, and back, makes Herdr draw every block of the window many times over: the sidebar's seven blocks, the tab bar, the headers and the chat, 13 times for each chat opened and closed. Example: the person clicks "Show chat" and the sidebar, where nothing changed, is drawn six times.

Found by the first battery of [issue 0120](0120-each-feature-has-a-battery-that-measures-its-time-and-resources.md), whose trace shows the cause: Herdr draws the whole window again for each shared value a mod writes and each layout command it runs, and once for those that come together. Of the ten shared values written for one chat opened and closed, most came alone.

### Scope

- In: the shared values the agents plugin writes when a chat is opened or closed.
- Out: what Herdr draws of its own for a pane split, parked, kept or closed.
- Out: the chat's own draws once it is open, and the draw stopped on a first opening ([issue 0121](0121-a-chat-s-first-opening-never-shows-a-red-line-for-a-stopped-draw.md)).

### Decision

None yet.

### Acceptance

- A1: for a chat opened and closed, the window is drawn fewer times than on main, as the battery's trace counts them, and the app spends less CPU, read with the two versions taking turns.
- A2: the header's button, the usage bar, the keyboard and the sidebar's agent are as before after each toggle.
- A3: a chat opened again shows its usage at once.

### Plan

- S1: what a toggle writes goes with the command that comes next, and a chat that closes writes only its own end (A1, A2, A3) | files: src/plugins/agents/src/, test/agents/profile/ | after: none | done | proof: `sh test/agents/run.sh profile` with `PROFILE_MOMENTS=opened`, before and after taking turns twice, 3 rounds each: for a chat opened and closed, the shared values written fall from 10 to 5 and the draws of all views from 223 to 168-186 (`PROFILE_TRACE=1`), the scripts from 255-258 to 215-229 ms and the CPU of the app from 1138-1200 to 1063-1115 ms; `sh test/agents/run.sh herdr`, 66 checks passed
