# Kimi Code session fixtures

Each file is a session's `agents/main/wire.jsonl` as Kimi Code 2.11.1 wrote it from its terminal screen in the Docker harness
image of `test/agents` (`herdr-chat-s0b`), with no network and no account, against a small fake model server that answers each
message with fixed calls. Kimi ran in a terminal of `herdr-core`; `hc send` typed each message and `hc keys` each key. The
lines that hold every tool's description and the system's prompt (`tools.settled`, `tool_select.initialized`,
`llm.tools_snapshot`, `profile.bind`) were taken out; the others are as written. The folders `/tmp/work` and `/tmp/home` of the
container are the only paths in them, and they hold no user name and no key (checked with `grep`).

- `tools.jsonl`: two commands at once, the second exits with 3; `Read`; `Write`; `Edit`; `Grep`, `Glob` and a `Read` of a file
  that is not there; `TodoList`; an answer after thoughts; a sub-agent; a request the model's server refused; `sleep 20`,
  stopped with Esc; a question, not answered yet.
- `asked.jsonl`: a command allowed, one refused with Esc and one with "Reject"; a question answered, and one dismissed; a
  sub-agent in the background, whose end Kimi tells the model in a message of its own.
- `plan.jsonl`: a command stopped, with a message waiting for it; two refused requests; `!echo by-hand`; a plan, approved.
- `undone.jsonl`: a session after `/undo` of its second message; a `/compact` that failed.
- `compact.jsonl`: `/compact`, `/undo` of the message after it, `!echo by-hand`.
- `steered.jsonl`: a message sent on while a command ran; an answer stopped half way.

## How they were made

`~/.kimi-code/config.toml` names a provider of type `openai` with the `base_url` of the fake server and any text as its
`api_key`, and a model with its `max_context_size`.

## What was seen of the file

- It is written at its end only. `/undo` adds a `context.undo` with how many messages are taken back.
- A call has its line once the person allowed or refused it; until then only `interaction.request` tells of it.
- A turn that was stopped tells the result of its open calls before its end.
- The size of the model's context is in no line.
