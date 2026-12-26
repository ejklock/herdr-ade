---
type: Issue
title: The worktree items of a space act where its agent works, shown as a chat too
description: Herdr's worktree dialogs took the folder a space was opened from when its agent was shown as a chat, often another project's; they now act where the agent works.
status: open
timestamp: 2026-12-26T18:46:31Z
---

## 0101. The worktree items of a space act where its agent works, shown as a chat too

A person shows an agent as a chat, opens the menu of its space and chooses "New worktree", "Open worktree" or "Remove worktree". Herdr's dialog takes the folder of the space's first terminal pane; a chat pane has none, so it took the folder the space was opened from. That is often a checkout of another project: a worktree could be made from it, or removed.

### Scope

- The worktree items of a space's menu act in the folder its agent works in, shown as a terminal or as a chat.
- "Remove worktree" removes nothing while an agent of the space is shown as a chat, and says what to do.
- Out: "Close" of a space whose agent is shown as a chat, which leaves the agent running.

### Decision

- 2026-12-26 (owner) The corrections of the chat mode come before the chat of Pi, OpenCode and Antigravity.

### Acceptance

- A1: a space opened in a worktree of one repository, its agent shown as a chat in a worktree of another: "New worktree" branches from the agent's repository.
- A2: in the same space "Remove worktree" removes neither worktree, the agent goes on running, and a message says to show its terminal first.
- A3: with the terminal shown again "Remove worktree" removes the agent's worktree alone, and the agent ends.

### Plan

- S1: the menu looks at git and opens the dialog in the agent's folder, and refuses the removal behind a chat | files: src/plugins/workspaces/src/ui/menu/, src/plugins/workspaces/src/roles/menu.ts | after: none | proof: `npm test --workspace src/plugins/workspaces` (`tests/ui/menu/`)
- S2: the sidebar harness proves A1, A2 and A3 | files: test/agents/sidebar-proof.sh | after: S1 | proof: in Herdr 0.1.21 `sh test/agents/run.sh sidebar`
