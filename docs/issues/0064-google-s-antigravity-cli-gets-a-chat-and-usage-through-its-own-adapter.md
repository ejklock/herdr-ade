---
type: Issue
title: Google's Antigravity CLI gets a chat and usage through its own adapter
description: Antigravity CLI shows its conversation and usage in Herdr through the package src/agents/antigravity, reading the transcript it writes.
status: open
timestamp: 2026-12-22T02:44:42Z
---

## 0064. Google's Antigravity CLI gets a chat and usage through its own adapter

### Scope

Google's Antigravity CLI (`agy`) gets a chat and usage in Herdr, as Claude Code, Pi and OpenCode do: its own package `src/agents/antigravity` (`@herdr-ade/agent-antigravity`, ADR 0016) behind the agent port and the usage snapshot port (ADR 0009). The owner asked for it on 2026-12-21 ("em fork já manda iniciar os adapters pra Pi, OpenCode e agy"; "quero que inicie o usage também"; "cada agent teria o seu, porém temos que ter os adapters e port").

- In: reading a running agy's conversation and following it, its tool calls and sub-agents, its prompt and permission requests, its usage (model, context, tokens, limits, cost), "Choose a conversation" when no exact evidence binds a terminal.
- Out: installing anything into agy (issue 0043 Decision of 2026-12-17); headless `-p` and ACP modes.

### Decision

- 2026-12-21 (owner, chooser) the package is named after the harness, `antigravity`, since the App and the IDE write the same layout as the CLI, and the work has its own issue. Not taken: `agy`; rows in issues 0038 and 0043.
- 2026-12-21 (owner, chooser) the transcript and database fixtures come from the Docker harness: a pinned agy runs offline against a fake model server in the Gemini API format, so captures are redone per release. Not taken: captures from the owner's Mac (real content, manual); deferring agy.
- 2026-12-27 (session, for slices S5 to S9) the conversation and the usage are read from `~/.gemini/antigravity-cli/brain/<id>/.system_generated/logs/transcript_full.jsonl`, and the evidence that binds a terminal is the lock its process holds open in `presence/<id>.lock`. Not taken: the conversation database, as the file holds the messages, the calls and the tokens; `--conversation <id>` in the process's argv, which no longer holds after `/clear` or `/resume`.
- 2026-12-21 (session, from an advisor's check) fixtures are taken by an allowlist of files plus a secret scan, never the whole `~/.gemini/antigravity-cli/` tree, which may hold sign-in material.
- 2026-12-21 (owner, chooser) when no source records cache writes, the usage shows that field empty (`W —`) and the hit rate from reads alone; the snapshot's `cacheWrite` becomes nullable in the port slice of issue 0038. Not taken: zero.
- 2026-12-21 (owner, chooser) the cost comes from a dated price table per model (Gemini, and the Claude and GPT models agy offers), as Claude Code's does; a model outside the table shows no cost. Not taken: no cost.
- 2026-12-21 (owner: "pode rodar esse comando") the limits parser starts from the owner's `agy usage --json` of agy 1.6.1, kept as `src/agents/antigravity/tests/fixtures/usage-json-1.6.1.json` (no account data in it). Its shape: `command.data.groups[]` (`Gemini Models`, `Claude and GPT models`), each with `buckets[]` of `{id, name, window: "weekly" | "5h", remaining_fraction, reset_time?}`; a bucket never used has no `reset_time`; `response` repeats it as a tab-separated table. Each bucket becomes one limit window labelled by its group, `usedPercent = (1 - remaining_fraction) * 100`.

### Acceptance

- A1: an agy started in a terminal with `--conversation <id>` shows its conversation in the chat, new turns within 1 s, and says which source served.
- A2: an agy with no exact evidence offers "Choose a conversation" from its cwd's conversations.
- A3: the usage bar shows agy's model, context and tokens, and its 5-hour and weekly limits when signed in with a Google account.

### Plan

Measured on agy 1.6.4, offline, 2026-12-27.

- S1: the reader helper tells which conversation an Antigravity process is in, by the lock it holds open; none open is a conversation with no message yet | files: src/plugins/agents/helper/ | after: none | proof: `cargo test --lib --test antigravity_session`
- S2: a conversation file is read as a conversation and its usage, with the cost of a dated price table | files: src/agents/antigravity/ | after: none | proof: `node --test 'src/agents/antigravity/tests/**/*.test.ts'`
- S3: an Antigravity terminal gets the chat and its model, context, tokens and cost; the card refuses a shell command, which `hc keys` cannot type and the model would get | files: src/plugins/agents/src/ | after: S1, S2 | proof: `node --test src/plugins/agents/tests/{adapters,bind,ui/composer}/*.test.ts`
- S4: the Antigravity chat runs in the Docker harness, agy 1.6.4 offline | files: test/agents/ | after: S3 | proof: `sh test/agents/run.sh antigravity-chat`, 48/48, 2026-12-27
- S5: the 5-hour and weekly limits, from `agy usage --json` of a signed-in agy | files: src/agents/antigravity/, src/plugins/agents/src/usage/ | after: S3. Needs an account of Google, and the owner's word to run it.
- S6: what Antigravity asks (a permission, a form) is read off its screen and answered in the chat | files: src/agents/antigravity/, src/plugins/agents/src/adapters/ | after: S4
- S7: "Choose a conversation" when no evidence binds the terminal (A2), and the shared server (`agy server`), whose processes hold no lock and which needs an account | files: src/plugins/agents/ | after: S3
- S8: a sub-agent's own conversation, and the part of a forked one from before the fork, each in a file of its own | files: src/agents/antigravity/, src/plugins/agents/src/ | after: S3
- S9: cache writes shown as unknown (`W —`) where no source records them, as decided above: the port's `cacheWrite` is still a number, and shows 0 | files: src/agents/port/, src/plugins/agents/src/usage/ | after: S3
