---
type: Issue
title: The usage strip of Claude Code reads new replies while an earlier page fails
description: While the reading of earlier lines of the transcript fails, the watch asks for nothing else, so the context on the strip stays as it was.
status: open
timestamp: 2026-12-29T13:36:19Z
---

## 0114. The usage strip of Claude Code reads new replies while an earlier page fails

The usage watch of a Claude Code terminal reads the newest 256 KiB of the transcript and, when they hold no reply, the lines before them. While that reading fails it asks for nothing else, so a reply written meanwhile is never read and the context on the strip stays as it was. A failure that says the file must be read again is never answered by reading it again either. Found on 2026-12-29 by a review that drove the watch with a follower whose earlier pages always fail; not seen in the app.

### Scope

- In: which call the Claude Code watch makes after an earlier page failed.
- Out: the watch of the agents that record their usage in the conversation, which already takes what the agent wrote between two tries.

### Decision

None yet.

### Acceptance

- A1: while an earlier page keeps failing, a reply the agent writes changes the context on the strip.
- A2: a failure that says the file must be read again has the newest window read again.

### Plan

- S1: the call after a failed page as the other watch picks it (A1, A2) | files: src/plugins/agents/src/usage/claude-watch.ts, src/plugins/agents/tests/usage/claude-watch.test.ts | after: none
