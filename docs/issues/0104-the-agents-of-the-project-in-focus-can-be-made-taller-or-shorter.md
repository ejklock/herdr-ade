---
type: Issue
title: The agents of the project in focus can be made taller or shorter
description: In focus the line between the files and the project's agents can be dragged, and the height stays for the next focus.
status: closed
timestamp: 2026-12-26T19:30:17Z
---

## 0104. The agents of the project in focus can be made taller or shorter

In focus the sidebar shows the project's files with its agents under them. The line between the two could not be dragged, while the one between Spaces and Agents out of focus can: the agents kept 240 px whatever the size of the file tree. The owner reported it from the Mac (2026-12-26).

The agents' block was a child of the sidebar's own column, which is `resizable: false` so that its header and footer keep their heights.

### Scope

- In: the line between the view and the agents of the project in focus, and the height it leaves.
- Out: the heights of the header and the footer, and the line between Spaces and Agents.

### Acceptance

- A1: in focus a drag of the line over the agents makes them taller or shorter, and the view above takes the rest.
- A2: a project put in focus later in the same window opens its agents at the dragged height, or at the last one of 90 px or more when they were dragged lower.
- A3: with no project in focus the agents' block stays closed, also under a drag at its place over the footer.

### Plan

- S1: the view and the agents in a column of their own whose line can be dragged, and the height kept for the next focus | files: layouts/Workspaces.json, src/plugins/workspaces/src/ui/chrome/, test/agents/sidebar-proof.sh, RECIPE.md | after: none | proof: `src/plugins/workspaces/tests/ui/chrome/focus.test.ts`, and in Herdr 0.1.21 the drag check of `sh test/agents/run.sh sidebar`, which leaves 240 px with the layout before and 380 px with this one
