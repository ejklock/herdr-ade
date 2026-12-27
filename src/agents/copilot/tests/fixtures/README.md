# Copilot CLI session fixtures

Each file is a session's `events.jsonl` as GitHub Copilot CLI 1.0.129 wrote it from its terminal screen in the Docker harness
image of `test/agents` (`herdr-chat-s0b`), with no network and no account, against a small fake model server that answers
each message with fixed calls. Copilot ran in a terminal of `herdr-core`, and `hc send` typed each message.

The lines of the types `system.message`, `instruction.update`, `session.tool_baseline` and `session.usage_checkpoint` were
taken out: they hold Copilot's own instructions for the model. Nothing else was changed. The folders `/tmp/work` and
`/tmp/home` of the container are the only paths in them, and they hold no user name and no key (checked with `grep`).

- `tools.jsonl` (claude-sonnet-4.6, `--allow-all`): a command; two at once, the second exits with 3; `create`; `edit`;
  `grep`, `glob` and three `view`, one of a file that is not there; `sql`; a sub-agent (`task`); `ask_user`, answered;
  `sleep 600`, stopped with Ctrl+C; `/compact`; a command again.
- `patches.jsonl` (gpt-5.4, `--allow-all`): an `apply_patch` that changes, makes and deletes a file; a form of four fields,
  answered.
- `denied.jsonl` (gpt-5.4): the same patch, its first two files allowed and the third refused, which stops the turn; the form,
  closed with Escape; a patch that does not apply; a tool Copilot does not have.
- `by-hand.jsonl` (claude-sonnet-4.6, `--allow-all`): a command; `!echo by-hand`; a `!` that exits with 4; a file named with
  `@`; a request the model's server refused.
- `rewound.jsonl` (claude-sonnet-4.6, `--allow-all`): a session after `/rewind` to its first message, then plan mode and a plan
  accepted.

## How they were made

`COPILOT_OFFLINE=true`, `COPILOT_PROVIDER_BASE_URL=http://127.0.0.1:8792/v1`, `COPILOT_MODEL` and any text in
`COPILOT_PROVIDER_API_KEY` have Copilot use the fake server; `trustedFolders` in `~/.copilot/config.json` names the folder.

## What was seen of the file

- It is written at its end only, but for `/rewind`, which cuts the same file short, adds a `session.info` and goes on.
- A call that was stopped has no `tool.execution_complete`. The `permission.completed` of a refused one comes after the `abort`.
- A sub-agent's own events are in the same file, each with an `agentId`.
