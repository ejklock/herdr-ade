# Pi session fixtures

`plain.jsonl`, `bash-resumed.jsonl` and `edit.jsonl` are the session files Pi 0.73.1 wrote with `--session <path>` in
the Docker harness image of `test/agents` (`herdr-chat-s0b`, built by `sh test/agents/run.sh pi`), headless and offline,
against the fake model server (`mock-llm-server` 0.2.2). They are copied as Pi wrote them: the container's working
folder (`/work`) is the only path in them, and they hold no host path, user name or key (checked with `grep`).

- `plain.jsonl`: one prompt, one text answer.
- `bash-resumed.jsonl`: three prompts, each run by `pi` again on the same `--session` file (Pi appends to it): a `bash`
  call that succeeds (`echo fake-tool-ok`) with its final text, a plain answer, and a `bash` call that fails
  (`echo partial-output; exit 3`), whose result has `isError: true` and ends with `Command exited with code 3`.
- `edit.jsonl`: a `write` that makes `/work/notes.txt`, a `read` of it, an `edit` of one line (its result holds
  `details.diff` and `details.firstChangedLine`) and a `bash` call that prints the file and its folder, then the final text.

The harness's own `replies.json` and `serve.mjs` give Pi one `bash` call and no `write`, `read` or `edit`, and match a
prompt by every user message of the conversation, so they cannot drive a resumed session or an edit. The capture uses
its own server script, in a scratch folder outside the repository, on the same image and the same Pi configuration
(`test/agents/pi/models.json`, `settings.json`). Pi writes no branch, no compaction and no reasoning block on this
server, so the tests make those lines by hand.

## How they were made

With the scratch folder `$CAP` holding `serve-pi.mjs` and `cap.sh` (below) and an empty `$CAP/out`, from the repository
root:

```sh
sh test/agents/run.sh pi   # builds the image herdr-chat-s0b when it is missing
sem --id se-heavy --fg docker run --rm --name pi-session-capture --init --network none \
  -v "$PWD/test/agents:/agents:ro" -v "$CAP:/cap:ro" -v "$CAP/out:/out" herdr-chat-s0b bash /cap/cap.sh
cp "$CAP"/out/plain.jsonl "$CAP"/out/bash-resumed.jsonl "$CAP"/out/edit.jsonl src/agents/pi/tests/fixtures/
```

`cap.sh`, which runs in the container:

```bash
#!/bin/bash
set -euo pipefail
export HOME=/root
mkdir -p /work "$HOME/.pi/agent" /out
cp /agents/pi/models.json /agents/pi/settings.json "$HOME/.pi/agent/"
cp /cap/serve-pi.mjs /opt/fake-server/serve-pi.mjs
node /opt/fake-server/serve-pi.mjs 8788 > /tmp/server-pi.log 2>&1 &
for _ in $(seq 100); do curl -sf http://127.0.0.1:8788/__mock/requests > /dev/null && break; sleep 0.1; done
cd /work
pi_turn() { timeout 180 pi -p --offline --no-context-files --session "$1" "$2"; }
pi_turn /out/plain.jsonl "Say hello."
pi_turn /out/bash-resumed.jsonl 'Run the shell command `echo fake-tool-ok` and tell me what it printed.'
pi_turn /out/bash-resumed.jsonl "Say hello again."
pi_turn /out/bash-resumed.jsonl "Run a failing command and tell me how it ended."
pi_turn /out/edit.jsonl "Write notes.txt in /work, then raise the count in it to 4."
```

`serve-pi.mjs`, the fake server: it answers by the last user message and by how many tool results follow it, so a
resumed session is answered as a new one.

```js
import { startMockLLM } from "mock-llm-server";

const port = Number(process.argv[2]);
const lastUser = (req) => {
  const index = req.messages.findLastIndex((m) => m.role === "user");
  return { text: typeof req.messages[index]?.content === "string" ? req.messages[index].content : JSON.stringify(req.messages[index]?.content), after: req.messages.slice(index + 1) };
};
const toolResults = (req) => lastUser(req).after.filter((m) => m.role === "tool").length;
const asks = (needle) => (req) => req.tools.length > 0 && lastUser(req).text.includes(needle);

const edit = [
  { name: "write", arguments: { path: "/work/notes.txt", content: "# Notes\ncount = [3]\nname = \"alpha\"\ndone = false\n" } },
  { name: "read", arguments: { path: "/work/notes.txt" } },
  { name: "edit", arguments: { path: "/work/notes.txt", edits: [{ oldText: "count = [3]", newText: "count = [4]" }] } },
  { name: "bash", arguments: { command: "cat -n /work/notes.txt && ls -la /work" } },
];

const mock = await startMockLLM({ port, fallback: "Hello. There is nothing to run." });
mock.on((req) => asks("echo fake-tool-ok")(req) && toolResults(req) === 0, { toolCalls: [{ name: "bash", arguments: { command: "echo fake-tool-ok" } }] });
mock.on((req) => asks("echo fake-tool-ok")(req) && toolResults(req) > 0, "Done: fake-tool-ok\n\nThe shell tool ran and printed what was asked:\n\n- command: `echo fake-tool-ok`\n- output: `fake-tool-ok`\n\n```sh\n$ echo fake-tool-ok\nfake-tool-ok\n```");
mock.on((req) => asks("failing command")(req) && toolResults(req) === 0, { toolCalls: [{ name: "bash", arguments: { command: "echo partial-output; exit 3" } }] });
mock.on((req) => asks("failing command")(req) && toolResults(req) > 0, "The command failed with exit code 3.");
mock.on((req) => asks("Write notes.txt")(req) && toolResults(req) < edit.length, (req) => ({ toolCalls: [edit[toolResults(req)]] }));
mock.on((req) => asks("Write notes.txt")(req) && toolResults(req) >= edit.length, "Done: notes.txt holds count = [4].");
process.stdout.write(`listening on ${mock.url}\n`);
```

## What Pi's files hold, as read from these

- Line 1 is the session header (`type: "session"`): it has an `id`, the session's UUID, but no `parentId`. Every later
  line has an `id` of 8 hex digits and a `parentId` (`null` on the first, which names no header); a resumed session
  continues the chain, so one file holds every turn.
- A message is `type: "message"` with `message.role` `user`, `assistant` or `toolResult`. An assistant message holds
  `toolCall` blocks (`id`, `name`, `arguments`) and text blocks, and `stopReason` `toolUse` or `stop`. A tool result
  has `toolCallId`, `toolName`, `content` blocks and `isError`.
- Pi's `bash` result has no exit code field: a command that fails is `isError: true` and its text ends with `Command exited
  with code N`. Its `edit` result carries `details.diff`, lines of ` N text`, `-N text` and `+N text` that name the
  line, with `...` where unchanged lines are left out.

## The agents that keep Pi's format

`pig.jsonl` (PiG 0.9.6), `oh-my-pi.jsonl`, `oh-my-pi-edits.jsonl`, `oh-my-pi-commands.jsonl` and
`oh-my-pi-cleared.jsonl` (oh-my-pi 19.8.15) and `prime.jsonl` (Prime 0.10.10) were written by each agent in a terminal of
a herdr-core, in a container with `--network none`, against a fake server of OpenAI's chat completions that answers a
known message with known tool calls and words. The working folder is `/tmp/work`, and they hold no other path of a host, no user name and no key.
Cut before they were copied: the text and the fields of PiG's `system` message, the data of oh-my-pi's
`committed-head` and `date-cwd-reminder` entries (its system prompt, 45 KB each time) and the `trace` in the details of its shell calls.

- `pig.jsonl`: two `bash` calls, one of which fails, a `read`, a `write`, an `edit`, reasoning, a request the server
  refused, a shell command of the person's, an answer stopped and a tool call stopped.
- `oh-my-pi.jsonl`: an `edit`, a `grep` with a `glob` and a `read`, an `eval` with a `todo`, a `task`, an `ask` and what
  oh-my-pi itself said between them (`developer` messages). Its title was asked for beside the conversation, by entries
  that hang off an earlier one and name the tip in `activeLeafId`.
- `oh-my-pi-edits.jsonl`: an edit of two places far apart in a file, whose diff leaves lines out with no mark, and one
  edit of two files.
- `oh-my-pi-commands.jsonl`: as `pig.jsonl`; the failed `bash` call ends with `[exit code 3]`.
- `oh-my-pi-cleared.jsonl`: three messages, `/clear`, and two more.
- `prime.jsonl`: as `pig.jsonl`. Prime has one tool, `python_repl`, whose Python it fetches on the first run, so offline
  no call of it succeeds; the tests make one by hand, by the shape its source writes (`crates/pa-core/src/tools/ipython.rs`).

## The question tool's screens

`ask/*.txt` are what `hc read` printed for Pi 1.12.0 with the extension `@juicesharp/rpiv-ask-user-question` 2.16.0 while
its tool `ask_user_question` waited, on 2026-12-29, in the same image with no network, against the fake model server.
The spaces at the end of each line are taken off; nothing else is changed. The terminal had 200 columns, the `narrow-*`
ones 60 by 40, and `short` 60 by 16.

- One question of one option: `single`, `single-own-words` (its last row open, two letters typed), `answered`.
- One question of several options: `alone` (one ticked).
- Several options first, then one: `several`, `several-ticked`, `several-own-row`, `several-next`, `review` (one answered).
- One option first, then several: `back` and `back-own-words` (the first question again after an answer),
  `review-complete`, `review-cancel`, `notes` (its notes open), `folded`.
- Outside what the card shows: `preview` and `preview-own-row` (options with a preview, 90 by 45), `saved-note`,
  `notes-long` (long notes open and scrolled, 100 by 60).
- Long names: `narrow-several`, `narrow-single`, `narrow-review`, `short` (rows cut by the terminal's height).

To capture them again: Pi's `package` folder and the extension's `node_modules` are mounted read-only, a file
`~/.pi/agent/extensions/ask/index.ts` exports the extension, the fake server answers the prompt with a call of the tool,
and each screen is read a second after its `hc keys`. A terminal gets its size from an `hc attach` under
`script -qfc "stty cols 60 rows 40; hc attach <terminal>"`.
