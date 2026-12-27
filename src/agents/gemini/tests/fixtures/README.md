# Gemini CLI conversation fixtures

`tools.jsonl` and `denied.jsonl` are conversation files Gemini CLI 0.74.1 wrote from its terminal screen in the Docker
harness image of `test/agents` (`herdr-chat-s0b`), with no network, against a small fake of the Gemini API that answers
each message with fixed calls. Gemini ran in a terminal of `herdr-core`, and `hc send` typed each message. Nothing was
changed in them. The folder `/tmp/work` of the container is the only path of a project in them, and they hold no user name
and no key (checked with `grep`).

The turns of `tools.jsonl` (`--approval-mode yolo`), by the person's message:

- `Run the shell`: a command that succeeds, the final text.
- `Run two`: two commands at once; the second exits with 3.
- `Write it`: `write_file` of a new file. `Change it`: `replace` in a file that is there.
- `Search it`: `grep_search`, `glob`, `list_directory`, a `read_file` and one of a file that is not there.
- `Plan it`: `write_todos`. `Ask me`: `ask_user`, answered.
- `Wait here`: `sleep 600`, stopped with Escape.
- `/compress`, then `Run the shell again`.

`denied.jsonl` has approvals on: in `Run two` the person did not allow the first command and allowed the second. It was then
left and gone on with (`--resume latest`).

## How they were made

`GOOGLE_GEMINI_BASE_URL=http://127.0.0.1:8791` names the fake server and `GEMINI_API_KEY` holds any text. The terminal is
started with `hc run --keep --json --bg --cwd /tmp/work -- gemini`, each message goes in with `hc send`, and the file is
then copied from `~/.gemini/tmp/work/chats`.

## What a file holds, as read from it and from the source of 0.74.1

- The first line has the conversation's id. It is missing in a file Gemini made again after it was deleted.
- A message is written again, whole and with the same id, as its calls go on: `scheduled`, then `success`, `error` or
  `cancelled`.
- `{"$set":{"lastUpdated":…}}` follows each message that was said. `/compress` writes the last messages once more, with new
  ids and no such line, and then a `$patch`.
- A command typed with `/` is in no line.
