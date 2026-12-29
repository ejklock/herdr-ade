---
type: Issue
title: A chat's first opening never shows a red line for a stopped draw
description: On the first opening of a chat Herdr now and then stops a draw and shows a red line over it until the next one.
status: open
timestamp: 2026-12-29T16:07:47Z
---

## 0121. A chat's first opening never shows a red line for a stopped draw

On the first opening of a chat, Herdr now and then stops one of its draws and shows a red line over the chat, "This view could not be re-rendered; showing the last version that worked", with "interrupted" under it. The next draw takes it away.

Seen on 2026-12-29 in Herdr 0.1.21 on Linux, in a container on a busy machine, with a chat of 61 turns opened after its code was loaded again: in 1 of 9 openings on main at f5b0bf58, for one shot, and in 1 of 9 with the change of [issue 0113](0113-switching-tab-or-space-and-a-chat-at-work-feel-smooth.md), for three shots. The app's log says nothing of it. Herdr stops a draw of a mod that takes more than 50 ms (`crates/herdr-shell/src/engine/quickjs/sandbox.rs` in Herdr's source at `51704c8`); that one of the chat's draws passed it is an inference from the word "interrupted", not measured.

### Scope

- In: which draw is stopped, what it spends, and a chat that opens without reaching the limit.
- Out: the other plugins, whose batteries count the same line ([issue 0120](0120-each-feature-has-a-battery-that-measures-its-time-and-resources.md)).

### Decision

None yet.

### Acceptance

- A1: the draw that is stopped and what it spends are shown by a run that has it happen every time.
- A2: the same run, with the change, shows no red line in 30 openings.

### Plan

- S1: the stopped draw reproduced and its cause found (A1) | files: test/agents/ | after: none
- S2: the first opening stays under the limit (A2) | files: src/plugins/agents/src/ui/conversation/ | after: S1
