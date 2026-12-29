---
type: Issue
title: A message sent from the chat reaches the agent once
description: A message sent from the chat stayed stuck, was sent again, and reached Claude Code twice.
status: open
timestamp: 2026-12-29T14:32:50Z
---

## 0119. A message sent from the chat reaches the agent once

A message with a picture stayed in Claude Code's prompt while the chat took it for sent. The next message was then held, and "Send anyway" joined the two in one. The owner saw it on 2026-12-29, with the agent on Linux and the app on a Mac, and the short message they sent next reached the agent twice.

The cause: Claude Code 2.1.358 shows "Pasting…" while it takes in a pasted picture, 1.1 to 3.5 s for one of 3.6 MB, and loses the Enter that `hc send` presses meanwhile. `hc send` still ends well. It answers `started: false` for an idle agent, which the chat did not read, and `started: true` for one that works. A picture of 60 KB is taken in before the Enter.

The chat's own composer, run against Claude Code in a container, gave the joined message the owner's transcript holds. The second arrival of the short message, alone and 6 s later, was not reproduced. It may be the owner's second press of it, which waited in the queue; that is an inference.

### Scope

- In: a message sent from the chat to an agent whose prompt the chat reads leaves the prompt, or the chat says that it did not.
- In: a message pressed meanwhile waits for it.
- Kept: Enter is never pressed when the prompt holds anything but the message and the draft it was sent over.

### Acceptance

- A1: a message with a large picture reaches Claude Code by itself, with the agent idle or at work.
- A2: a message pressed while the picture is taken in arrives after it, apart and once.
- A3: when the message stays in the prompt all the same, it is back in the card, which says why.

### Plan

- S1: the message is submitted once the picture was taken in (A1, A2, A3) | files: src/plugins/agents/src/ui/composer/store.ts, src/plugins/agents/src/ui/composer/left-in-prompt.ts, src/agents/claude-code/src/prompt.ts, src/agents/port/src/prompt.ts and their tests | after: none | proof: the composer's tests, red before and green after; the composer run against Claude Code 2.1.358 delivered both messages apart, in order and once, idle and at work, and a picture over a draft and with a text of 12 lines
- S2: the same seen in the app with an agent on another machine (A1, A2) | files: test/agents/ | after: S1
- S3: the looks taken before a send also wait while a picture is taken in, as one pasted with Ctrl+V in the terminal may be; found by reading, to be reproduced first | files: src/plugins/agents/src/ui/composer/store.ts | after: S1
