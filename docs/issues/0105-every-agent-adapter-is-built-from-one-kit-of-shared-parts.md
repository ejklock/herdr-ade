---
type: Issue
title: Every agent adapter is built from one kit of shared parts
description: Three agent adapters repeat the same parts; a private package holds them, so an adapter for another agent writes only what is that agent's own.
status: open
timestamp: 2026-12-27T14:55:50Z
---

## 0105. Every agent adapter is built from one kit of shared parts

## Every agent adapter is built from one kit of shared parts

Three adapters (Claude Code, Pi, OpenCode) were written one after another, and each new one repeated the last: 14 functions and constants of one name and one job in all three, 19 more in two of them, 23 shell functions copied between two proof scripts. The owner wants every agent Herdr knows supported, so what the adapters share becomes a package of its own before the next one is written. It amends [ADR 0016](../adr/0016-each-agent-harness-is-its-own-workspace-package-behind-a-shared-agent-port.md).

### Scope

- In: a private package `src/agents/kit` (`@herdr-ade/agent-kit`) with the parts adapters are built from, the three adapters moved onto it with no change a person sees, the same for what the plugin, the reader helper and the Docker harness repeat per agent, and one contract test every adapter passes.
- Out: publishing the kit for other people's adapters; support for a new agent, which gets its own issue.

### Decision

- 2026-12-27 (owner: "Vamos trazer suporte a todos") every agent in Herdr's program table gets support.
- 2026-12-27 (owner: "talvez um sdk", then option A) a kit of parts that each adapter composes. Not taken: one engine driven by a description of each agent, since the formats differ too much (a tree of entries in Pi, rows written again in OpenCode) and each exception would become a rule of the engine; going on with a copy per adapter.
- 2026-12-27 (owner, with option A) the order: the kit, the three adapters on it, then Codex as the first adapter written on it, before what the chat on OpenCode still lacks (issue 0038 R4d).
- 2026-12-27 (session, for every later adapter) a part enters the kit only when two adapters use it.

### Acceptance

- A1: no function that reads a tool call as a change, a command, a read or a search, or that holds and draws a conversation's lines, is written in two adapters.
- A2: the three adapters pass their tests as they stood before the move, and the bundled mods draw the same conversations.
- A3: one contract test runs on every adapter: a line given twice adds nothing, a page in front and lines at the end give the turns of the whole, a turn nothing changed is the same object, and a line that arrives costs its turn and not the conversation.
- A4: a new agent is a package and a registry entry; no other file of the plugin names it.

### Plan

The parts move out of the adapters one kind at a time, each step with the adapters' own tests unchanged. The kit holds only pure functions and classes over plain data, as the adapters do.

- K1: the kit package takes the port's helpers and the tool views the adapters repeat (the hunks of a patch, a replacement and a new file; a command, a read, a search, questions) | files: src/agents/kit/, src/agents/port/, src/agents/claude-code/src/, src/agents/pi/src/, src/agents/opencode/src/, .dependency-cruiser.cjs | after: none | proof: `node --test 'src/agents/*/tests/**/*.test.ts'` with the adapters' tests as they stood
- K2: every adapter reads a line's record the same way and passes the contract test of A3, the ways of holding lines (Claude Code's chain, Pi's branch) staying in their adapters until a second agent needs one; OpenCode's messages written again moved to the kit (`placed-turns.ts`) when Gemini needed it | files: src/agents/kit/, src/agents/*/src/, src/agents/*/tests/ | after: K1 | proof: `node --test 'src/agents/*/tests/**/*.test.ts'` (`tests/port-conversation.test.ts` of each adapter)
- K3: the registry composes a harness from its binding, its follower and its usage, one file per agent, and nothing outside `adapters/` and `bind/` names an agent but the watch of Claude Code's own usage | files: src/plugins/agents/src/adapters/, src/plugins/agents/src/bind/, src/plugins/agents/src/usage/ | after: K1 | proof: `node --test src/plugins/agents/tests/adapters/registry.test.ts src/plugins/agents/tests/bind/bind.test.ts`
- K4: the reader helper opens any agent's SQLite read-only, at a known schema, from a list of the tables and columns allowed | files: src/plugins/agents/helper/ | after: none
- K5: the Docker harness's proofs of an agent's chat in one Herdr terminal share one file of steps; Pi's, on a second machine, keeps its own | files: test/agents/ | after: none | proof: `sh test/agents/run.sh opencode-chat`
