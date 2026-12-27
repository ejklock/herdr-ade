---
type: Issue
title: Every agent Herdr knows gets a chat and its usage
description: The 19 agents of Herdr's program table with no chat get one, with their usage, on the shared agent kit, in the order their formats allow.
status: open
timestamp: 2026-12-27T15:09:28Z
---

## 0106. Every agent Herdr knows gets a chat and its usage

## Every agent Herdr knows gets a chat and its usage

The Herdr app names 23 agents in its program table. Claude Code, Pi and OpenCode have a chat; Antigravity has its own issue ([0064](0064-google-s-antigravity-cli-gets-a-chat-and-usage-through-its-own-adapter.md)). The owner wants all of them. [Research 0006](../research/0006-where-the-agents-herdr-knows-keep-their-conversations.md) says where each keeps its conversation.

### Scope

- In: for each agent, a chat that follows its conversation and sends to its terminal, and its usage where it keeps any.
- Out: installing anything into an agent; reading a file or a column that holds sign-in material.

### Decision

- 2026-12-27 (owner: "Vamos trazer suporte a todos") all of them, on the agent kit of [issue 0105](0105-every-agent-adapter-is-built-from-one-kit-of-shared-parts.md).
- 2026-12-27 (owner) Codex is the first, before what the chat on OpenCode still lacks.
- 2026-12-27 (owner: "Foque nos mais comerciais e famosos") the best-known commercial agents come first: Codex, Gemini, Copilot, Cursor, Antigravity, Grok. Not taken: the order by format, which put the agents of Pi's format second.

### Acceptance

- A1: each agent's chat opens on its terminal by exact evidence, or offers the conversations of its folder to choose from, and shows a new turn within 1 s.
- A2: each agent runs in the Docker harness, offline, at a pinned version, or its slice says why it cannot and what was read instead.
- A3: an agent whose conversation cannot be read from outside says so in the chat, with its reason.

### Plan

One slice per agent or per family, each its own pull request, written in full when it starts. An agent whose format is closed starts with a session the real agent wrote.

- H1: Codex, its usage and its plan limits | files: src/agents/codex/, src/plugins/agents/ | after: issue 0105 K1, K3
- H2: Gemini | files: src/agents/gemini/, src/plugins/agents/ | after: H1
- H3: Copilot, after a session it wrote was read | files: src/agents/ | after: H1
- H4: Cursor, after a session it wrote was read | files: src/agents/, src/plugins/agents/helper/ | after: H1
- H5: Antigravity, as issue 0064 has it | files: src/agents/antigravity/ | after: H1
- H6: Grok, after a session it wrote was read | files: src/agents/ | after: H1
- H7: the others: PiG, oh-my-pi, Prime and Command Code (Pi's format); goose, Crush and Hermes (databases); Kimi; Amp, Kiro, Qoder, Mastra Code, Muse and DeepSeek Harness, each after a session it wrote was read | files: src/agents/ | after: H1
