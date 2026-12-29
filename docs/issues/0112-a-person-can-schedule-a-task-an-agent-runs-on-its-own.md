---
type: Issue
title: A person can schedule a task an agent runs on its own
description: A task with its agent, its instruction and how often it runs, started by the system even with Herdr closed, its runs read in a tab of their own.
status: open
timestamp: 2026-12-29T13:19:09Z
---

## 0112. A person can schedule a task an agent runs on its own

A person who wants an agent to do the same work every day or week starts it by hand each time. Example: "every weekday at 9:00, Claude Code reviews the open pull requests of this project" should be set once, with the agent, the instruction and how often, and then run on its own.

### Scope

- In: creating, editing, pausing and deleting a scheduled task: its agent, its instruction and how often it runs.
- In: running it when its time comes, with Herdr open or closed.
- Not yet specified: the folder and machine a task runs in, what happens to a run missed while the computer was off, a run whose turn before has not ended, permissions an unattended agent asks for, and how long runs are kept; asked about before the first slice.

### Decision

- 2026-12-29 (owner) a scheduled task runs with Herdr closed too, so a service of the system starts it. Not taken: running only while Herdr is open, with one late run at its next start; the scheduler of each agent, which not every agent has.
- 2026-12-29 (owner, as a question: "will a tab of scheduled threads do?") the runs are read in one place of their own, a tab of scheduled threads, whose wireframe the owner confirms before the first slice. Not taken: a new background tab for each run; one conversation all runs share; a result with no conversation.

### Acceptance

- A1: a task set for a time runs once at that time, with Herdr open and with it closed.

### Plan

- S1: a proof that an agent can be started with its first message while no Herdr window is open, on Linux and on macOS | files: none | after: none
