---
type: Issue
title: A message sent from the chat reaches the agent once
description: A message sent from the chat stayed stuck, was sent again, and reached Claude Code twice.
status: open
timestamp: 2026-12-29T14:32:50Z
---

## 0119. A message sent from the chat reaches the agent once

A message sent from the chat to Claude Code stayed stuck, was sent again by the owner, and then the stuck one arrived too, so the agent got it twice. It was seen on 2026-12-29, with the agent on Linux and the app on a Mac. The cause is not known.

What the agent's transcript holds, in UTC:

- 14:19:14: the agent's turn ends.
- 14:20:53.607: one message arrives, with an image, a long text and, on its last line, the short text the owner had sent.
- 14:20:59.8: the short text arrives again, alone.

Two readings fit, and neither is proved. The short text may have been held in the chat, and gone out after the long message landed. Or its first send may have been taken as failed, so its text went back to the field in front of or behind the long one, while it was still to be sent.

### Scope

- In: a message sent from the chat reaches the agent once, or stays in the chat and says that it did not go out.

What the owner remembers: the short message was sent, Claude Code got busy, the owner went to another screen, and the chat gave up on the send. On the next message the chat said that one was stuck and not sent. The owner chose to send anyway, and the new and the old one both arrived.

### Acceptance

- A1: a test reproduces a message that is stuck and then arrives twice.
- A2: the same steps deliver it once.

### Plan

- S1: the steps are reproduced and the cause is named (A1) | files: src/plugins/agents/tests/ | after: none
- S2: the message arrives once (A2) | files: src/plugins/agents/src/ui/composer/, src/plugins/agents/src/chat-view/ | after: S1
