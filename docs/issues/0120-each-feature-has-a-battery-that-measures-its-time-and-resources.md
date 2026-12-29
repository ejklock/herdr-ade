---
type: Issue
title: Each feature has a battery that measures its time and resources
description: Each feature of the four plugins is measured in an isolated app in the moments a person meets, with its time, CPU and memory, and its own code is profiled by function.
status: open
timestamp: 2026-12-29T16:07:47Z
---

## 0120. Each feature has a battery that measures its time and resources

The owner asked on 2026-12-29 for batteries of profiling for each module and feature, to see where to cut time and use of resources. Example: the measures of [issue 0113](0113-switching-tab-or-space-and-a-chat-at-work-feel-smooth.md) were taken by scripts of one session, on three moments of the chat, and no other plugin has a number.

### Scope

- In: a mode of the Docker harness that measures each feature in the app, in the moments a person meets: first opening, at rest, in use, hidden.
- In: for each moment the script time, the time to build the elements, the frame time and the draws (`HERDR_APP_BENCH`), and the CPU and memory of the app, of herdr-core and of the reader helper.
- In: a profile of a feature's own code, by function, of time and of allocation.
- In: the features of the four plugins: the sidebar, the switcher and the status bar; the chat, the usage, the pane header and the tab bar; the editor, Files, Changes, the diff and the search; the browser pane.
- Out: cutting what the batteries find, which is work of its own, ordered by the numbers.
- In: a check that says when a change makes a feature slower or heavier than it was on main.
- Not yet specified: the size of each limit and whether passing it stops a merge or only warns, asked about once the first full reading says how much the numbers vary.

### Decision

- 2026-12-29 (owner) each module and feature has a battery of its own, that measures time and use of resources.
- 2026-12-29 (owner) a new feature must not make the app slower: the batteries also guard against it.
- 2026-12-29 (owner) every measure is taken the same way, with the app drawing on the machine's graphics card. A battery without the card stops, unless it is asked to draw on the processor, and its report says which drew; the comparison of two checkouts (S4) and the one with the last release (S8) refuse results drawn by different ones. Not taken: the group of the card given to the container, whose app runs as root and opens the card without it.

### What Herdr and its engine offer

Read on 2026-12-29 in the public source of Herdr at `51704c8`, whose version is 0.1.21, and in the manuals of the engines.

- Herdr runs the mods on `quickjs-jit` 0.14.2, a QuickJS with a JIT. Neither the manual of [QuickJS](https://bellard.org/quickjs/quickjs.html) nor that of [quickjs-ng](https://quickjs-ng.github.io/quickjs/cli/) names a CPU profiler; both have a dump of the memory in use, on their own command line. No profiler by JavaScript function was found in the engine Herdr uses.
- `HERDR_APP_BENCH` is Herdr's own counter, one line a second for the whole window (`src/bench.rs`): it does not say which mod spent the time.
- Herdr has a benchmark of its own, [`scripts/bench.py`](https://github.com/herdrdev/herdr-app), with the CPU, the memory and the draws of the app in fixed scenes. The scenes are of terminals, not of our mods.
- `show_fps_monitor()` of `gpui-fps` draws a monitor over the window. It is for the eye: no call reads its numbers.
- A draw of a mod may take 50 ms, an event or a task 500 ms and the load of a mod 5 s; past that Herdr stops it (`crates/herdr-shell/src/engine/quickjs/sandbox.rs`).
- Each reload of a mod keeps its memory until the runtime is replaced (`memory_share` in the same folder), so a battery that reloads mods must not read memory after it.

### Acceptance

- A1: one command measures one feature, or all, in an isolated app, and writes one table: each moment with its numbers, the run count and the spread.
- A2: two checkouts are compared by the same command with their rounds interleaved, and a difference within the spread is said to be none.
- A3: a run that could not reach a moment, or whose set-up failed, says so and gives no number for it.
- A4: a banner "This view could not be re-rendered" seen in any moment is counted in the table.
- A5: for one feature, a second command writes which functions take the time and which allocate. It says that it runs on Node, whose times are not the app's: Herdr runs the mods on QuickJS.
- A6: a change that makes a feature draw more times, or build more elements, for the same action than main does fails a test that runs on every pull request, with the feature and both numbers.
- A7: before a release, the same command compares the app with the last release and names each feature that got slower or heavier beyond the spread.
- A8: the longest draw of each feature is in the table, beside the 50 ms at which Herdr stops one.
- A9: the first full reading is recorded, with the features in order of cost.

### Plan

- S1: one battery end to end, the chat's, from the scripts of issue 0113 (A1, A3, A4) | files: test/agents/ | after: none | done | proof: `sh test/agents/run.sh profile`, 59 checks passed, and `node --test test/heavy/profile.test.mjs`; the table counts the draws Herdr stopped, which the banner tells of
- S2: the batteries of the sidebar, the switcher, the status bar, the tab bar, the pane header and the usage (A1) | files: test/agents/ | after: S1
- S3: the batteries of the editor, Files, Changes, the diff, the search and the browser pane (A1) | files: test/agents/ | after: S1
- S4: two checkouts compared (A2) | files: test/agents/ | after: S1
- S5: the profile by function (A5) | files: test/perf/ | after: none
- S6: the first full reading (A8, A9) | files: none | after: S2, S3, S5
- S7: the counts of draws and elements of each feature held by tests, on every pull request (A6) | files: src/plugins/ | after: S6
- S8: the comparison with the last release (A7) | files: test/agents/, bin/ | after: S4, S6
