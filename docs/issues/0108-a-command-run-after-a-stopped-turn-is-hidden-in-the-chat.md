---
type: Issue
title: A command run after a stopped turn is hidden in the chat
description: After a turn stopped before the agent said anything, the chat folded the Interrupted line and a command the person ran next; both stay in sight.
status: closed
timestamp: 2026-12-28T02:14:55Z
---

## 0108. A command run after a stopped turn is hidden in the chat

## A command run after a stopped turn is hidden in the chat

A person stops a turn before the agent said anything, then runs a shell command with an exclamation mark. The chat showed neither: with no text in the turn, all of it was folded behind "Worked for 5 s", the "Interrupted" line and the command with its output included. Seen with Kimi Code in the Docker harness on 2026-12-27; Grok's and Copilot's chats draw such a command in the same turn, by the same rule.

### Scope

- In: what a finished turn with no text keeps in sight after the person stopped it.
- Out: a command run after a turn that did say something, which was in sight already.

### Decision

- None of the owner's: the chat's promise that what happens after the agent's work stays in sight already covers it.

### Acceptance

- A1: after a stop with no text, the "Interrupted" line and a command run after it are in sight, and the work before them stays folded.

### Plan

- S1: the fold of a finished turn with no text ends before the notice of the stop | files: src/plugins/agents/src/chat-view/rows.ts | after: none | proof: `node --test src/plugins/agents/tests/chat-view/rows.test.ts`
