# Codex session fixture

`tools.jsonl` is the session file Codex 0.180.0 wrote from its terminal screen in the Docker harness image of
`test/agents` (`herdr-chat-s0b`), with no network, against the fake model server (`mock-llm-server` 0.2.2, which answers
the OpenAI Responses API Codex asks for). Codex ran in a terminal of `herdr-core` with `--no-daemon`, and `hc send` typed
each message. Only one thing was changed: Codex's own instructions to the model (`base_instructions` and the `developer`
messages, some 20 KB) are replaced by `(left out)`. The folder `/tmp/work` of the container is the only path of a
project in it, and it holds no user name and no key (checked with `grep`).

Its turns, by the person's message:

- `Run the shell`: reasoning, a command that succeeds, the final text.
- `Run two`: two commands at once; the second exits with 3.
- `Search it`: a `grep`, a `sed -n` and an `ls`, which Codex itself tells apart as a search, a read and a list.
- `Edit it`: a patch that changes `x.txt` and adds `y.txt`.
- `See it`: `view_image` of a picture.
- `Wait here`: `sleep 600`, stopped with Escape.
- `Help me`: a call of a tool Codex refuses (`unsupported call`), as the fake server cannot name the tool's namespace.
- `/compact`, then `Run the shell` again.

## How it was made

The configuration (`~/.codex/config.toml`) names the fake server as a provider, which needs no key:

```toml
model = "gpt-5.4"
model_provider = "fake"
approval_policy = "never"
sandbox_mode = "danger-full-access"
[model_providers.fake]
name = "Fake"
base_url = "http://127.0.0.1:8790/v1"
wire_api = "responses"
```

The fake server answers a message with the calls named above and every other request with one fixed text. The terminal is
started with `hc run --keep --json --bg --cwd /tmp/work -- codex --no-daemon`, each message goes in with `hc send`, and
the file is then copied from `~/.codex/sessions`.

## What the file holds, as read from it and from the source of 0.180.0

- `session_meta` is the first line; `history_mode` is `paginated` for a session started by this version.
- A turn is `task_started` … `task_complete` (with `error.message` when it failed) or `turn_aborted`.
- A `response_item` of type `function_call` is written before its tool runs; its `item_completed` event comes when the
  tool ends, with the same id in `item.id` as the call's `call_id`, and the `function_call_output` after it. A call that
  was stopped, or refused, has an output and no item.
- A command that goes on in the background gets an output at once and its item when it ends (from the source).
