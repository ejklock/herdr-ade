# Fixtures

One session each, a line for each message, oldest first: `seq`, the number of the message's row, and `line`, what the reader
helper's `crush-rows` gives of it. Captured from Crush 1.2.1 in a container with no network, against a fake model server and
a scratch home, so no line holds anything of a person's.

- `tools.jsonl`: Crush asks nothing. A command, two commands of which one fails, a write, a view and an edit, a search with
  three tools, an edit of a missing file, a list of tasks, a thought, a sub-agent and its report, a command in the background
  and its report, a request the model's server refused, a command the person ran with `!`, a command stopped with Escape, a
  message sent while a command ran and the summary of a compaction.
- `asked.jsonl`: a command that runs without a question, a question answered, one cancelled with Escape, a command the
  person denied with Escape, and a last message.
