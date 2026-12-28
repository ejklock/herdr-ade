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

- H1a: a Codex session file is read as a conversation | files: src/agents/codex/ | after: issue 0105 K1 | proof: `node --test 'src/agents/codex/tests/**/*.test.ts'`
- H1b: the reader helper tells which session a Codex process is in, by its report, its open files or its terminal's title, and lists a folder's sessions | files: src/plugins/agents/helper/ | after: none | proof: `cargo test --lib --test codex_session --test codex_sessions`
- H1c: a Codex terminal gets the chat, the list to choose from, and its tokens, context and plan limits | files: src/plugins/agents/src/ | after: H1a, H1b, issue 0105 K3 | proof: `node --test src/plugins/agents/tests/{adapters,bind,usage}/*.test.ts` and `sh test/agents/run.sh codex-chat`
- H1d: the chat reads what Codex asks in its terminal: an approval, a question, and the menu that `/new` opens in a git repository, which today takes the next message sent from the chat; and its list of commands | files: src/agents/codex/, src/plugins/agents/src/adapters/ | after: H1c
- H1e: the pictures of a message to Codex, and the conversations of its sub-agents | files: src/agents/codex/, src/plugins/agents/ | after: H1c
- H2a: the reader helper tells which conversation a Gemini process is in, which Gemini tells nobody: the one file of the folder opened within 30 seconds of the process's start, then the ones `/clear` led to, by `logs.json`, which keeps the id of the process's first conversation; and lists a folder's conversations | files: src/plugins/agents/helper/ | after: H1b | proof: `cargo test --lib --test gemini_session`
- H2b: a Gemini conversation is read, whose messages are written again as they grow and can be taken back or shortened | files: src/agents/gemini/, src/agents/kit/ | after: issue 0105 K1 | proof: `node --test 'src/agents/gemini/tests/**/*.test.ts'`
- H2c: a Gemini terminal gets the chat and its tokens; the chat sends nothing while the title says `Action Required`, since Gemini reports no request to Herdr and the Enter of a message approves the command it asks about | files: src/plugins/agents/src/ | after: H2a, H2b | proof: `node --test src/plugins/agents/tests/{adapters,bind,chat}/*.test.ts` and `sh test/agents/run.sh gemini-chat`
- H2d: the Gemini chat runs in the Docker harness, Gemini 0.74.1 offline | files: test/agents/ | after: H2c | proof: `sh test/agents/run.sh gemini-chat`
- H2e: the chat reads what Gemini asks in its terminal and answers it, and the sidebar's list of agents shows its status by the title | files: src/agents/gemini/, src/plugins/agents/src/adapters/, src/plugins/workspaces/ | after: H2c
- H3a: the reader helper tells which session a Copilot process is in, by what Copilot told Herdr, else the only one it holds, else the one its title names | files: src/plugins/agents/helper/ | after: H1b | proof: `cargo test --lib --test copilot_session`
- H3b: a Copilot session file is read as a conversation and its usage | files: src/agents/copilot/, src/agents/kit/ | after: issue 0105 K1 | proof: `node --test 'src/agents/copilot/tests/**/*.test.ts'`
- H3c: a Copilot terminal gets the chat, its tokens and its context, and Stop presses Ctrl+C, which Copilot stops at (issue 0107) | files: src/plugins/agents/src/ | after: H3a, H3b | proof: `node --test src/plugins/agents/tests/{adapters,bind,usage}/*.test.ts`
- H3d: the Copilot chat runs in the Docker harness, Copilot 1.0.129 offline | files: test/agents/ | after: H3c | proof: `sh test/agents/run.sh copilot-chat`, 47/47, 2026-12-27
- H3e: the chat answers what Copilot asks in its terminal, and shows the pictures of a message and a sub-agent's own conversation | files: src/agents/copilot/, src/plugins/agents/src/adapters/ | after: H3c
- H4: Cursor, after a session it wrote was read | files: src/agents/, src/plugins/agents/helper/ | after: H1c
- H5: Antigravity, in the slices S1 to S9 of issue 0064, of which S1 to S4 give the chat and the usage | files: src/agents/antigravity/ | after: H1c | proof: `sh test/agents/run.sh antigravity-chat`, 48/48, 2026-12-27
- H6a: the reader helper tells which session a Grok process is in: the only one it lists as open, else the one its log tells last; and the size of its context | files: src/plugins/agents/helper/ | after: H1b | proof: `cargo test --lib --test grok_session`
- H6b: a Grok session file is read as a conversation and its usage | files: src/agents/grok/ | after: issue 0105 K1 | proof: `node --test 'src/agents/grok/tests/**/*.test.ts'`
- H6c: a Grok terminal gets the chat, its tokens, cost and context; Stop presses Ctrl+C (issue 0107), and a shell command goes out after a typed `!`, since a pasted one goes to the model | files: src/plugins/agents/src/ | after: H6a, H6b | proof: `node --test src/plugins/agents/tests/{adapters,bind,usage,ui/composer}/*.test.ts`
- H6d: the Grok chat runs in the Docker harness, Grok 1.0.116 offline | files: test/agents/ | after: H6c | proof: `sh test/agents/run.sh grok-chat`, 48/48, 2026-12-27
- H6e: the chat follows Grok when the person goes to another open session by `Ctrl+[`, `Ctrl+]` or the dashboard, which Grok writes nowhere: only its screen's first line names the session (`Fix it │ /work … ‹ 1/3 ›`). Until then the chat shows the session before until the next message, which bends A1 | files: src/plugins/agents/src/ | after: H6c
- H6f: the chat answers what Grok asks in its terminal, and shows a sub-agent's own conversation | files: src/agents/grok/, src/plugins/agents/src/adapters/ | after: H6c
- H7a: the reader helper tells which session a PiG, an oh-my-pi and a Prime process is in, by what each told Herdr | files: src/plugins/agents/helper/ | after: none | proof: `cargo test --lib --test pi_session`
- H7b: the session files of PiG, oh-my-pi and Prime are read by Pi's adapter, and the usage of the four counts every call the agent counts itself | files: src/agents/pi/ | after: issue 0105 K1 | proof: `node --test 'src/agents/pi/tests/**/*.test.ts'`
- H7c: a terminal of PiG, oh-my-pi or Prime gets the chat, its tokens and its cost | files: src/plugins/agents/src/ | after: H7a, H7b | proof: `node --test src/plugins/agents/tests/{adapters,bind}/*.test.ts`
- H7d: their chats run in the Docker harness, PiG 0.9.6, oh-my-pi 19.8.15 and Prime 0.10.10 offline | files: test/agents/ | after: H7c | proof: `sh test/agents/run.sh pig-chat`, `omp-chat` (44/44 each) and `prime-chat` (43/43), 2026-12-27
- H7e: the chat answers what oh-my-pi asks (`ask`, an approval) and shows a sub-agent's own conversation, which it and Prime keep in files of their own; and what Prime's Python prints is read from a session with it running, which needs the internet once | files: src/agents/pi/, src/plugins/agents/src/adapters/ | after: H7c
- H9a: the reader helper tells which session a Kimi Code process is in, by what Kimi told Herdr | files: src/plugins/agents/helper/ | after: H7a | proof: `cargo test --lib --test kimi_session`
- H9b: a Kimi Code session file is read as a conversation and its usage; the size of the context is not in it, only in the `config.toml` that may also hold keys | files: src/agents/kimi/ | after: issue 0105 K1 | proof: `node --test 'src/agents/kimi/tests/**/*.test.ts'`
- H9c: a Kimi Code terminal gets the chat and its tokens | files: src/plugins/agents/src/ | after: H9a, H9b | proof: `node --test src/plugins/agents/tests/{adapters,bind}/*.test.ts`
- H9d: the Kimi Code chat runs in the Docker harness, Kimi Code 2.11.1 offline | files: test/agents/ | after: H9c | proof: `sh test/agents/run.sh kimi-chat`, 47/47, 2026-12-27
- H9e: the chat answers what Kimi Code asks in its terminal, and shows a sub-agent's own conversation, which Kimi keeps in a file of its own | files: src/agents/kimi/, src/plugins/agents/src/adapters/ | after: H9c
- H11a: the reader helper tells which session a goose process is in, or which fit, reads its messages and lists a folder's sessions | files: src/plugins/agents/helper/ | after: none | proof: `cargo test --lib --test goose --test opencode`
- H11b: goose's messages are read as a conversation and its usage | files: src/agents/goose/, src/agents/kit/ | after: H11a | proof: `node --test 'src/agents/{goose,kit,opencode}/tests/**/*.test.ts'`
- H11c: a goose terminal gets the chat, its tokens and its cost, and a message typed while goose works waits for the turn to end | files: src/plugins/agents/src/ | after: H11b | proof: `node --test 'src/plugins/agents/tests/**/*.test.ts'`
- H11d: the goose chat runs in the Docker harness, goose 1.64.0 offline | files: test/agents/ | after: H11c | proof: `sh test/agents/run.sh goose-chat`, 50 checks, 2026-12-28
- H11e: after `/new` the goose chat follows the new session by itself, the chat answers what goose asks in its terminal, and shows a sub-agent's own conversation, which goose keeps as a session | files: src/agents/goose/, src/plugins/agents/ | after: H11c
- H12a: the reader helper tells which session a Crush process is in, by what Crush told Herdr, and reads its messages | files: src/plugins/agents/helper/ | after: H11a | proof: `cargo test --lib --test crush --test goose --test opencode`
- H12b: Crush's messages are read as a conversation, with its model and its cost; the size of the context is only in the file that may also hold keys | files: src/agents/crush/, src/agents/kit/ | after: H12a | proof: `node --test 'src/agents/{kit,crush}/tests/**/*.test.ts'`
- H12c: a Crush terminal gets the chat and its cost, and Stop presses Esc three times | files: src/plugins/agents/src/ | after: H12b | proof: `node --test 'src/plugins/agents/tests/**/*.test.ts'`
- H12d: the Crush chat runs in the Docker harness, Crush 1.2.1 offline | files: test/agents/ | after: H12c | proof: `sh test/agents/run.sh crush-chat`, 47 checks, 2026-12-28
- H12e: the chat answers what Crush asks in its terminal, and shows a sub-agent's own conversation, which Crush keeps as a session | files: src/agents/crush/, src/plugins/agents/ | after: H12c
- H13a: the reader helper tells which session a Hermes process is in, by what Hermes told Herdr, and reads its messages | files: src/plugins/agents/helper/ | after: H12a | proof: `cargo test --lib --test hermes --test crush`
- H13b: Hermes' messages are read as a conversation, with its model, its tokens and its cost where Hermes knows the price | files: src/agents/hermes/ | after: H13a, H12b | proof: `node --test 'src/agents/hermes/tests/**/*.test.ts'`
- H13c: a Hermes terminal gets the chat and its usage; Stop, which presses Ctrl+C, asks Herdr first whether Hermes still works, since the same key closes it at its prompt, and goose too | files: src/plugins/agents/src/ | after: H13b | proof: `node --test 'src/plugins/agents/tests/**/*.test.ts'`
- H13d: the Hermes chat runs in the Docker harness, Hermes 1.1.2 offline | files: test/agents/ | after: H13c | proof: `sh test/agents/run.sh hermes-chat`, 45 checks, 2026-12-28
- H13e: the chat answers what Hermes asks in its terminal, its question about `/new` among it, and shows a sub-agent's own conversation, which Hermes keeps as a session | files: src/agents/hermes/, src/plugins/agents/ | after: H13c
- H14a: the reader helper tells which session a Command Code process is in, by the record it keeps of itself | files: src/plugins/agents/helper/ | after: H1c | proof: `cargo test --lib --test command_code_session`
- H14b: Command Code's session file, a tree as Pi's, is read as a conversation, with its model, its tokens and its cost where it tells one; the tree moves to the kit | files: src/agents/kit/, src/agents/pi/, src/agents/command-code/ | after: H14a | proof: `node --test 'src/agents/{kit,pi,command-code}/tests/**/*.test.ts'`
- H14c: a Command Code terminal gets the chat and its usage, and a message it writes late stays shown while it works | files: src/plugins/agents/src/ | after: H14b | proof: `node --test 'src/plugins/agents/tests/**/*.test.ts'`
- H14d: the Command Code chat runs in the Docker harness, Command Code 1.100.3 offline | files: test/agents/ | after: H14c | proof: `sh test/agents/run.sh command-code-chat`, 46 checks, 2026-12-28
- H14e: the chat answers what Command Code asks in its terminal | files: src/agents/command-code/, src/plugins/agents/ | after: H14c
- H8: the others: Mastra Code, Muse and DeepSeek Harness, each after a session it wrote was read | files: src/agents/ | after: H1c
- H10: Amp, Kiro and Qoder, which run only signed in: each after a session was recorded with an account the owner lends for it. Amp keeps its threads on its server, so its chat may have nothing to read | files: src/agents/ | after: H1c
