---
type: Research
title: Where the agents Herdr knows keep their conversations
description: Which agents of the Herdr app's program table can a chat read from outside, and which of them share a format?
status: Draft
timestamp: 2026-12-27T15:09:28Z
---

# 0006. Where the agents Herdr knows keep their conversations

# 0006. Where the agents Herdr knows keep their conversations

## Question

Which of the 23 agents in the program table of the Herdr app 0.1.21 can a chat read from outside, with nothing installed in them, and which of them share a format? It orders the work of [issue 0105](../issues/0105-every-agent-adapter-is-built-from-one-kit-of-shared-parts.md) and of the issue that brings every agent.

## Method

On 2026-12-27 the program table was read out of the app's binary. Three read-only surveys then took the 19 agents with no adapter: the source at a shallow clone where the project is open (Codex `rust-v0.180.0`, Gemini 0.74.1, Kimi `b4e3a82`, goose `250d77d`, Crush `cac8b60`, Hermes `95e707d1`, oh-my-pi 19.8.14, PiG, Prime Agent), the published package read as text where it is closed (Grok 1.0.116, Copilot 1.0.129, Command Code 1.100.3, Mastra Code 0.52.3), documentation otherwise. No agent was installed, run or signed in to, so nothing here was seen live. Claude Code, Pi, OpenCode and Antigravity have their own issues and were left out.

"Status" is OSC 7501, without which Herdr lists no agent. "Session told" is OSC 7577, by which a program tells herdr-core how to resume it, the evidence that binds a Pi terminal today.

## Findings

| Agent | Conversation | Tokens kept | Status | Session told | Confidence |
|---|---|---|---|---|---|
| Codex | JSONL per session, one item per line, written as it works; plan limits in it | yes | yes, 0.175.0 | yes, 0.176.1 | high [1] |
| PiG | Pi's JSONL, version 3 | yes | yes, 0.5.0 | yes, 0.9.0 | high [2] |
| oh-my-pi | Pi's JSONL, version 3, in folders named another way | yes, with cost | yes, 19.6.0 | yes, by file | high [3] |
| Prime | Pi's JSONL, version 3, in one flat folder | yes, with cost | yes, 0.10.4 | yes | high [4] |
| Command Code | JSONL with a version 3 header, a folder per project | not verified | yes, 1.97.0 | not found | medium [5] |
| goose | SQLite, one database, a row per message | yes, with cost | yes | not found | high [6] |
| Crush | SQLite, one database per project | yes, with cost | yes | not found | medium [7] |
| Hermes | SQLite, one database, a row per message | yes, with cost | inferred from a comment | not found | medium [8] |
| Kimi | JSON and a JSONL of what was exchanged | yes | yes | yes | medium [9] |
| Gemini | JSONL per session, a line per message | yes | no | no | high [10] |
| Grok | JSONL files per session, seen as names in a closed binary | likely | yes | not found | low [11] |
| Qoder | JSONL like Claude Code's, by community sources | not verified | not found | not found | low [12] |
| Kiro | SQLite, by community sources | not found | not found | not found | low [13] |
| Mastra Code | LibSQL database | not verified | not in the package | not found | medium [14] |
| Copilot | JSONL per session, by community sources | not verified | not found | one string, not confirmed | low [15] |
| Cursor | SQLite per chat, by community sources | not found | not found | not found | low [16] |
| Amp | JSON per thread; one report says it stopped writing them on 2026-03-31 | not found | not found | not found | low [17] |
| Muse | a journal whose folder no source names; its program could not be obtained | over its protocol | not in its SDK | not found | low [18] |
| DeepSeek Harness | none of its own: `dsh-tui` is a third party's client of a local web server | in the server | no | no | medium [19] |

Every store lies beside files that hold sign-in material (`auth.json`, `credentials`, settings), so each adapter names the files and the columns it reads and reads no other.

## Implications

- Four agents write Pi's format: one adapter with a root and a name rule per agent covers PiG, oh-my-pi and Prime, and Command Code once a terminal can be tied to its session.
- The report that binds Pi's terminals also comes from Codex, PiG, oh-my-pi, Prime and Kimi: the reader helper's Pi command becomes one for any agent that tells its session.
- goose, Crush, Hermes, OpenCode and Antigravity keep databases: the helper's way of opening one read-only at a known schema serves them all.
- Agents that tell no session need the list a person chooses from, which OpenCode's chat has.
- An agent with no status does not appear in Herdr's list of agents, so its chat has to open from its terminal alone.

## Open Questions

- Whether Herdr 0.1.21 binds each report as it does Pi's: each needs a run in the Docker harness, offline, against a fake model server.
- The formats of Copilot, Cursor, Amp, Kiro, Qoder, Grok and Muse: they are closed, and need a session written on a machine where the person uses them.
- Which program the name `dsh-tui` should mean: the third party's client, or DeepSeek's own `dsh`.

# References

[1] [openai/codex](https://github.com/openai/codex), `codex-rs/rollout/src/recorder.rs`, `codex-rs/tui/src/app/terminal_resume.rs`, `codex-rs/tui/src/terminal_program_status.rs`. Accessed on: 2026-12-27.

[2] [Pi-in-Go/PiG](https://github.com/Pi-in-Go/PiG). Accessed on: 2026-12-27.

[3] [can1357/oh-my-pi](https://github.com/can1357/oh-my-pi), `session-manager.ts`, `session-entries.ts`, `run-status.ts`. Accessed on: 2026-12-27.

[4] [PrimeIntellect-ai/prime-agent](https://github.com/PrimeIntellect-ai/prime-agent), `program_resume.rs`, `CHANGELOG.md`. Accessed on: 2026-12-27.

[5] [command-code](https://www.npmjs.com/package/command-code), the published package. Accessed on: 2026-12-27.

[6] [block/goose](https://github.com/block/goose), `session_manager.rs`, `crates/goose-cli/src/session/program_status.rs`. Accessed on: 2026-12-27.

[7] [charmbracelet/crush](https://github.com/charmbracelet/crush), `internal/config/load.go`, `internal/ui/model/program_status.go`. Accessed on: 2026-12-27.

[8] [NousResearch/hermes-agent](https://github.com/NousResearch/hermes-agent), `persistence/sqlite/_schema_ddl.py`. Accessed on: 2026-12-27.

[9] [Kimi Code sessions](https://moonshotai.github.io/kimi-code/en/guides/sessions) and its source, `packages/pi-tui/src/program-status.ts`, `program-resume.ts`. Accessed on: 2026-12-27.

[10] [google-gemini/gemini-cli](https://github.com/google-gemini/gemini-cli). Accessed on: 2026-12-27.

[11] [Grok Build](https://docs.grok.com/build/overview) and the published package `@xai-official/grok`. Accessed on: 2026-12-27.

[12] [Qoder session storage](https://docs.qoder.com/cli/sdk/session-storage). Accessed on: 2026-12-27.

[13] [Kiro session management](https://kiro.dev/docs/cli/chat/session-management/). Accessed on: 2026-12-27.

[14] [mastracode](https://www.npmjs.com/package/mastracode), the published package. Accessed on: 2026-12-27.

[15] [Copilot CLI local history](https://jazzyalex.github.io/agent-sessions/guides/copilot-cli-local-history.html), a community source, and the published package. Accessed on: 2026-12-27.

[16] [Cursor agent local history](https://jazzyalex.github.io/agent-sessions/guides/cursor-agent-local-history.html), a community source. Accessed on: 2026-12-27.

[17] [Amp's manual](https://ampcode.com/manual), and [a report that local threads stopped](https://github.com/vshulcz/deja-vu/issues/4355). Accessed on: 2026-12-27.

[18] [Muse Code](https://dev.meta.ai/products/muse-code). Accessed on: 2026-12-27.

[19] [dsh-tui](https://www.npmjs.com/package/dsh-tui), the published package. Accessed on: 2026-12-27.
