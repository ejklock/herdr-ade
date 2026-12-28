# Fixtures

One session each, a line for each message, oldest first: `seq`, the number of the message's row, and `line`, what the reader
helper's `hermes-rows` gives of it. Captured from Hermes 1.1.2 in a container with no network, against a fake model server and
a scratch home, so no line holds anything of a person's.

- `tools.jsonl`: Hermes asks nothing. A command, two commands of which one fails, a write, a read and an edit, two searches, an
  edit of a missing file, a list of tasks, a script, a skill read and a memory kept, a thought, a command in the background and
  its report, a search of the web and a page that both fail, a sub-agent and its report, a request the model's server refused,
  a command and an answer stopped with Ctrl+C, a message sent while a command ran, a compaction and a last message.
- `asked.jsonl`: a command the person denied, a question answered, one cancelled with Ctrl+C, and a last message.
