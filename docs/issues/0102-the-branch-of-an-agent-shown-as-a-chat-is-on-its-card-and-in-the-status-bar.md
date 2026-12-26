---
type: Issue
title: The branch of an agent shown as a chat is on its card and in the status bar
description: Herdr tells no branch once an agent is shown as a chat; the app now looks it up when the chat opens and when a turn ends.
status: open
timestamp: 2026-12-26T18:52:40Z
---

## 0102. The branch of an agent shown as a chat is on its card and in the status bar

The card of an agent and the status bar say the branch it works on, but not once it is shown as a chat: Herdr gives a branch for a terminal in a pane alone, and a chat parks its terminal.

### Scope

- The branch on the card of an agent shown as a chat, in both card styles and in focus, in the status bar, and in the line of the chat's own message field.
- Out: a branch switched by a person in another terminal while the agent rests, which shows after its next turn.

### Decision

- 2026-12-26 (owner) The corrections of the chat mode come before the chat of Pi, OpenCode and Antigravity.

### Acceptance

- A1: an agent shown as a chat has on its card, and in the status bar while its space is shown, the branch of the folder it works in.
- A2: a branch switched during a turn of the chat shows in the three places when the turn ends.
- A3: a machine that does not answer keeps the last branch known, and is asked again a minute later.
- A4: with no agent shown as a chat, no program is run and the terminals are not read.

### Plan

- S1: the header looks up where each agent shown as a chat works, and the cards and the status bar read it | files: src/plugins/workspaces/src/kernel/terminal-places.ts, src/plugins/workspaces/src/ui/chrome/, src/plugins/workspaces/src/adapters/repo.ts, src/plugins/workspaces/src/roles/ | after: none | proof: `npm test --workspace src/plugins/workspaces` (`tests/kernel/terminal-places.test.ts`, `tests/ui/chrome/terminals.test.ts`, `tests/ui/switcher/roles.test.ts`)
- S2: the sidebar harness proves A1 and A2 | files: test/agents/sidebar-proof.sh | after: S1 | proof: in Herdr 0.1.21 `sh test/agents/run.sh sidebar`
- S3: the line of the chat's message field reads the same branch | files: src/core/kernel/src/shared-keys.ts, src/plugins/agents/src/adapters/terminals.ts | after: S1 | proof: `npm test --workspace src/plugins/agents` (`tests/adapters/terminals.test.ts`)
