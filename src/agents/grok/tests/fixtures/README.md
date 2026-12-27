# Grok session fixtures

Each file is a session's `updates.jsonl` as Grok 1.0.116 wrote it from its terminal screen in the Docker harness image of
`test/agents` (`herdr-chat-s0b`), with no network and no account, against a small fake model server that answers each message
with fixed calls. Grok ran in a terminal of `herdr-core`, and `hc send` typed each message. Nothing was changed. The folders
`/tmp/work` and `/tmp/home` of the container are the only paths in them, and they hold no user name and no key (checked with
`grep`).

- `tools.jsonl`: a command; two at once, the second exits with 3; `write`; `search_replace`, and one that
  finds nothing; `grep`, `list_dir` and two `read_file`, one of a file that is not there; `todo_write`; a request the model's
  server refused; a sub-agent; `!echo mine` pasted, which goes to the model; a command sent to the background; `sleep 600`,
  stopped with Ctrl+C; a form, not answered yet.
- `stopped.jsonl`: the same, stopped twice; the form, answered; plan mode; a command in the background that
  ends after its turn, which Grok tells the model in the person's name.
- `refused.jsonl`: two commands, the second refused; the same, stopped with Ctrl+C while it asks.
- `plan.jsonl`: plan mode, a plan sent back with a note, the plan approved, the form declined.
- `background.jsonl`: a sub-agent in the background; a plan, not answered yet.
- `rewound.jsonl`: a session after `/rewind` to its second message, which Grok puts back in the prompt.
- `shell.jsonl`: commands the person ran in the shell mode: one that exits with 4, one of two lines, and one stopped.
- `usage.jsonl`, `picture.jsonl`: answers of a server that tells cached and reasoning tokens; a picture pasted.
- `compact.jsonl`: a context of 13,000 tokens that fills up; the fake model's summaries were refused.

## How they were made

`~/.grok/config.toml` names a model with the `base_url` of the fake server, any text as its `api_key` and its `context_window`.

## What was seen of the file

- It is written at its end only. `/rewind` adds a `rewind_marker` with the number of the message gone back to, and that number
  is given again to the next message.
- A message of several parts has a line for each, all with one `promptIndex`.
- A call that was stopped has no `tool_call_update` that ends it. A command the person ran has its line only once it ended.
- `/compact` with little in the context leaves nothing in the file.
