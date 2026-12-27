# Fixtures

One session each, as the reader helper's `opencode-rows` gives it: a message with its parts per line, oldest first.
Captured from OpenCode 2.4.4 in a container with no network, against a fake model server and a scratch home, so no line
holds anything of a person's.

- `every-tool.jsonl`: a command, a command that fails, a write, a read, an edit, a grep, a glob, a read of a missing file,
  a question answered in the terminal, a sub-agent that ends in the background, a command stopped with Esc, a shell command
  of the person's, a compaction that failed and a last message.
- `sub-agent.jsonl`: the sub-agent's own session.
