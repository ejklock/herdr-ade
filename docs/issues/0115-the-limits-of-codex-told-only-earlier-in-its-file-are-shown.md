---
type: Issue
title: The limits of Codex told only earlier in its file are shown
description: The Codex tally stops reading once the model and the counts are known, so limits told only in an earlier part of the file never show.
status: open
timestamp: 2026-12-29T13:36:19Z
---

## 0115. The limits of Codex told only earlier in its file are shown

The usage tally of Codex says that nothing earlier in the session file can tell more once the model and the token counts are known. The account's limits are not part of that rule. When the newest window holds a count with no limits, and only an earlier part of the file tells them, that part is never read and the limit columns are missing on coming back to the chat. Found on 2026-12-29 by a review that drove the real tally with such a file; how often Codex writes one is not known.

### Scope

- In: when the Codex tally needs no earlier lines.
- Out: asking Codex for the limits outside its session file.

### Decision

None yet.

### Acceptance

- A1: with the limits told only in an earlier part of the session file, the strip shows them.
- A2: a session file that tells no limits at all is not read whole again and again.

### Plan

- S1: how often Codex writes a count with no limits, counted in real session files | files: none | after: none
- S2: the tally reads on for the limits (A1, A2) | files: src/agents/codex/src/usage.ts, src/agents/codex/tests/ | after: S1
