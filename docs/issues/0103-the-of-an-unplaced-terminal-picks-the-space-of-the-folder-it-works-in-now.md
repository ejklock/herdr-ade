---
type: Issue
title: The + of an unplaced terminal picks the space of the folder it works in now
description: Herdr lists the folder a terminal was opened in, so after a cd the + of its Unplaced row offered another project's space.
status: open
timestamp: 2026-12-26T19:02:47Z
---

## 0103. The + of an unplaced terminal picks the space of the folder it works in now

The "+" of a row under "Unplaced" adds the terminal to the space that works in its folder. Herdr lists the folder a terminal was opened in, whatever `cd` came after, so a terminal opened in one project and taken to another was offered to the first one's space.

### Scope

- The space the "+" names and adds to, and the folder written on the row.
- Out: which terminals are under "Unplaced".

### Decision

- 2026-12-23 (owner) An agent must not end in another project's space (issue 0066).

### Acceptance

- A1: a terminal opened in the folder of one space, and then taken by `cd` to that of another, is added by its "+" to the second.
- A2: the row and the tooltip of the "+" say that folder and that space before the click.
- A3: while the core does not say the folder, the one the terminal was opened in stands, as before.

### Plan

- S1: the spaces list asks the core for the folder of each unplaced terminal | files: src/plugins/workspaces/src/ui/spaces/, src/plugins/workspaces/src/adapters/ | after: none | proof: `npm test --workspace src/plugins/workspaces` (`tests/ui/spaces/`, `tests/adapters/spaces.test.ts`)
- S2: the sidebar harness proves A1 | files: test/agents/sidebar-proof.sh | after: S1 | proof: in Herdr 0.1.21 `sh test/agents/run.sh sidebar`
