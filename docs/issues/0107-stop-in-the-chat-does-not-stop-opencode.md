---
type: Issue
title: Stop in the chat does not stop OpenCode
description: Stop and Esc in the chat press the keys that stop the agent in the terminal, two Escs for OpenCode, whose turn went on after Herdr's own stop.
status: closed
timestamp: 2026-12-27T18:22:08Z
---

## 0107. Stop in the chat does not stop OpenCode

## Stop in the chat does not stop OpenCode

Stop in the chat's card, and Esc in its field, run `hc interrupt`. Herdr's core answers it with one Esc for an agent that reports its status. OpenCode takes the first Esc as a question and stops at the second, so the turn went on, and the card took no second Stop until the turn ended.

### Scope

- In: Stop and Esc in the chat end the turn of every agent that has a chat.
- Out: `hc interrupt` itself, which is Herdr's; the Stop of Herdr's own chat.

### Decision

- A harness names the keys that stop it (`stopKeys`) only where Herdr's own stop does not stop it. GitHub Copilot's entry ([issue 0106](0106-every-agent-herdr-knows-gets-a-chat-and-its-usage.md), slice H3) uses it: Copilot stops at Ctrl+C, not at Esc.

### Acceptance

- A1: Stop pressed in the card while OpenCode runs a long command ends the turn and the command, and the card takes messages again.
- A2: Codex and Gemini, which Herdr's own stop stops, still stop from the card.

### Plan

- S1: a harness names its stop keys, OpenCode's are two presses of Esc, and each chat proof stops a turn from the card | files: src/plugins/agents/src/, test/agents/ | after: none | proof: `sh test/agents/run.sh opencode-chat` 47/47, `codex-chat` 48/48 and `gemini-chat` 50/50, 2026-12-27
