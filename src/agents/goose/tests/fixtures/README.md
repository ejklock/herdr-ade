# Fixtures

One session each, a line for each message, oldest first: `seq`, the number goose gave the message, and `line`, what the
reader helper's `goose-rows` gives of it. Captured from goose 1.64.0 in a container with no network, against a fake model
server and a scratch home, so no line holds anything of a person's.

- `tools.jsonl`: a command, two commands of which one fails, a write, an edit, a tree, an edit of a missing file, a
  thought, a sub-agent, a command stopped with Ctrl+C, a request the model's server refused, `/compact`, an answer stopped
  with Ctrl+C and a last message.
- `refused.jsonl`: a command the person denied, one they stopped with Ctrl+C while they were asked, and a write they
  cancelled.
- `sub-agent.jsonl`: the sub-agent's own session.
