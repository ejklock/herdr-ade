# reader-helper

A small Rust binary that reads the conversations of coding agents on the machine where they live. Herdr's agents plugin sends it
to the agent's machine and runs it once per call (ADR 0011). It uses `std`, plus `serde` and `serde_json` (pinned) for
the commands that read values (`usage`, `bind`, `pi-session`, `pig-session`, `omp-session`, `prime-session`, `codex-session`, `codex-sessions`, `gemini-session`, `gemini-sessions`, `copilot-session`, `grok-session`, `antigravity-session`, `kimi-session`, `goose-session`, `crush-session`, `hermes-session`, `command-code-session`, `subagents`), and `rusqlite` (pinned, with SQLite compiled in)
for the databases of OpenCode, goose, Crush and Hermes; `follow` and `image` keep the file's bytes as they are. It runs on
Linux, macOS and Windows (x86-64); on Windows it also uses `windows-sys` (pinned; its file-system, process, security and
foundation parts only) to ask for a file's identity and for a process's creation time, state and user.

## Commands

Every argument is checked before anything is read. No value read from a file is used as a path or a command.

| Command | Does |
| --- | --- |
| `follow [--tick MS] ROOT SECONDS BUDGET (PATH WHERE)...` | The whole new lines of the transcripts, filtered, with their byte ranges. Waits for growth when every `WHERE` is an offset. |
| `usage ROOT PATH OFFSET [since=MS] [KEY...]` | The token totals of a transcript from an offset on, each message once, with where to resume. |
| `bind PID [ROOT]` | The session id and transcript path of a Claude Code process, or `no transcript yet <session id>`, or `can't tell`. |
| `pi-session PID` | The session id and file of a Pi process, from what Pi told herdr-core, or `can't tell`. |
| `pig-session PID`, `omp-session PID`, `prime-session PID` | The same of a PiG, an oh-my-pi and a Prime process, which tell herdr-core theirs. |
| `codex-session PID [TITLE]` | The session id and file of a Codex process, from what it told herdr-core, the files it has open or the title of its terminal, or `no transcript yet <session id>`, or `can't tell` with what there is to choose from. |
| `codex-sessions ROOT FOLDER COUNT` | The Codex sessions of a folder, the one changed last first, for a person to choose from. |
| `gemini-session PID` | The id and file of the conversation a Gemini CLI process is in, from what Gemini writes in the folder's own, or `can't tell` with what there is to choose from. |
| `gemini-sessions ROOT FOLDER COUNT` | The Gemini conversations of a folder, the one changed last first, for a person to choose from. |
| `copilot-session PID [TITLE]` | The session id and file of a Copilot CLI process, from what it told herdr-core, or the sessions it holds and the title of its terminal, or `no transcript yet <session id>`, or `can't tell`. |
| `grok-session PID` | The session id and file of a Grok process, from the sessions Grok lists as open in it and its log, and the size of the model's context, or `no transcript yet <session id>`, or `can't tell`. |
| `antigravity-session PID` | The id and file of the conversation an Antigravity CLI process is in, from the lock it has open, or `no transcript yet <id>`, or `can't tell`, with `another empty` below it for one nobody wrote in yet. |
| `goose-session PID` | The session id of a goose process and the database it is in, or `can't tell` with the database and the ids that fit, or `unknown schema`. |
| `goose-rows [--tick MS] DB SESSION SECONDS BUDGET WHERE` | The messages of a goose session, and where to go on. Waits for a change when `WHERE` is a `from`. |
| `goose-sessions DB FOLDER COUNT` | The goose sessions of a folder, newest first. |
| `crush-session PID` | The session id of a Crush process and the database it is in, from what Crush told herdr-core, or `can't tell`, with the database and `another empty` below it for a new conversation, or `unknown schema`. |
| `crush-rows [--tick MS] DB SESSION SECONDS BUDGET WHERE` | The messages of a Crush session, and where to go on. Waits for a change when `WHERE` is a `from`. |
| `hermes-session PID` | The session id of a Hermes process and the database it is in, from what Hermes told herdr-core, or `can't tell`, with the database and `another empty` below it for a session not saved yet, or `unknown schema`. |
| `hermes-rows [--tick MS] DB SESSION SECONDS BUDGET WHERE` | The messages of a Hermes session, and where to go on. Waits for a change when `WHERE` is a `from`. |
| `kimi-session PID` | The session id and file of a Kimi Code process, from what Kimi told herdr-core, or `can't tell`. |
| `command-code-session PID` | The session id and file of a Command Code process, from the record it keeps of itself, or `no transcript yet <session id>`, or `can't tell`. |
| `opencode-session PID TITLE` | The session an OpenCode process shows, from the title of its terminal, and the database it is in. |
| `opencode-rows [--tick MS] DB SESSION SECONDS BUDGET WHERE` | The messages of an OpenCode session with their parts, and where to go on. Waits for a change when `WHERE` is a `from`. |
| `opencode-sessions DB FOLDER COUNT` | The OpenCode sessions of a folder, newest first, for a person to choose from. |
| `image ROOT PATH START END` | The bytes of a range of a transcript, at most 4 MiB a call. |
| `subagents ROOT PATH` | One JSON line per sub-agent of a session, `{"agentId","toolUseId","finished","size"}`, read from its `<session>/subagents/agent-<id>.meta.json` files, `size` being the bytes of the `agent-<id>.jsonl` beside it (left out when that is not a regular file), newest first (at most the 500 newest, each a regular file of at most 64 KiB with a plain `toolUseId`); nothing when the session has no such folder. |

Any other command, including `serve`, is unknown: exit 2.

### follow

`WHERE` is an offset (a line start), optionally followed by `@` and the identity of the file the offset was read from
(`OFFSET@VOLUME:ID`, below), `tail:W` (the last `W` bytes) or `before:E:W` (the `W` bytes before the line
start `E`). `tail` and `before` answer at once and drop the first record when the window began inside a line. `SECONDS`
is at most 600; `BUDGET` (bytes of delivered text) is per file and stops the file after the line that crosses it.

`--tick MS`, a whole number from 10 to 1000 before the other arguments, is how often `follow` looks at its files while
it waits. The default is 20. Anything else (`9`, `1001`, `0`, `-5`, `20ms`, no value) is exit 2 with nothing written.

The answer is tab-separated records, one per line:

- `L idx start end text`: a delivered line; `end` is the byte after its newline;
- `F idx next size more first identity`: where the file continues, the size seen, whether the budget stopped it (1 or 0),
  where its first whole line starts (empty: none) and which file it is (`VOLUME:ID`, below);
- `S idx size`: the file is shorter than the offset asked, or is not the file the offset was read from.

The identity names the open file apart from its path and length: `VOLUME:ID`, each in hexadecimal (the helper writes it in lowercase and reads either case), the volume
up to 16 digits and the id up to 32 (wide enough for a 128-bit file id and a volume serial). On Unix they are the
device and the inode; on Windows they are the volume serial number and the 128-bit file id that
`GetFileInformationByHandleEx` gives (`FileIdInfo`), and a file system that has no file ids (FAT) makes `follow` exit 4. The reader keeps the identity of each `F` record and passes it back with the next offset. A
`WHERE` with an identity that is not that form is exit 2; `tail` and `before` take none, and an offset with no identity
(a first open) is not compared.

A file counts as replaced when its identity is not the one passed back with the offset, or, during the wait, is not the
one the call first looked at: another file was renamed over the transcript, between two calls or while one waited. The
first look's files stay open to the end of the call, so no new file at a path is given the old one's inode meanwhile.
`follow` then answers `S` with the new file's size, as it does for a file that shrank, whatever that size is, and the
reader starts again from the file's end (`tail`) rather than continuing the old offset in the new file. A file
rewritten in place shorter is `S` as before, and a file only appended to is read from the offset. A path removed during
the wait is exit 3. A file rewritten in place to a longer size keeps its identity and is read from the offset, which
yields wrong lines; Claude Code only appends to a transcript, so it does not do this. A file deleted and a new one
created may be given the inode number of the old when no call holds the old one open; between two calls that is not
told apart.

The filter reads text and never parses a value, so the bytes it keeps are the file's. It drops lines whose `type` is
bookkeeping (`api-request`, `api-request-blob`, `api-request-route`, `api-request-shape`, `atis-latch`, `last-prompt`,
`queue-operation`, `system.message`, `tools-used`) and `attachment` lines of nine known context kinds, but a dropped line whose top-level
`uuid` is a string leaves a stub with the line's byte range: `{"type":…,"uuid":…,"parentUuid":…,"logicalParentUuid":…}`,
each key only when the line has it (a null `parentUuid` or `logicalParentUuid` stays null; a value that is neither text nor
null, or text over 128 bytes, is left out, and a `uuid` that is not text or is over 128 bytes drops the line whole). The
lines after a dropped one name it as their parent, so the stub keeps them in their chain; it never holds the line's
content, and the budget counts its own size. A dropped line with no top-level `uuid` (`api-request`, `last-prompt`) leaves
nothing. It replaces a base64 image part, whatever the size of its data, by
`{"image":{"line","start","end","media_type","bytes"}}` with the byte range of the data (`image` reads it back). An image
part is Claude Code's compact `{"type":"image","source":{"type":"base64",…}}` with `media_type` then `data` (a person's
attachment) or `data` then `media_type` (the picture a tool returned), no other key and no other spacing. Pi's image
part is `{"type":"image","data":…,"mimeType":…}`: `type` first with the value `image`, then a non-empty base64 `data`
and a non-empty `mimeType` in either order, in any spacing and with any other keys (which the reference leaves out); the
reference's `media_type` is the `mimeType`. A part with either value missing, repeated or empty is not an image. It replaces any
other string over 64 KiB by `{"elided":{"line","start","end","bytes"}}`. A line with an unterminated string is
delivered unchanged.

### usage

Prints one JSON line: `messages`, `input_tokens`, `output_tokens`, `cache_creation_input_tokens`,
`cache_read_input_tokens`, `next` (where the next scan starts, after the last whole line), `recent` (the last 64
message keys, oldest first, each `<message.id>:<requestId>`) and `models` (the same tokens split by what sets their
price). A scan of the next file, or of the same file from `next`,
is given those keys (at most 64 as arguments) and never counts a key again.

With `since=MS`, milliseconds since 1970, only the messages whose first line has a `timestamp` of that time or later
count. The key of a message left out is among the keys printed, as any other.

The counting rules are those of JavaScript's `JSON.parse`, because the plugin reads the same lines in TypeScript:

- a count written `1.0` or `1e0` is 1; a count that is negative, fractional (`1.5`) or not a number counts nothing for
  that field, and the other fields of the line still count;
- a key written twice takes its last value;
- `usage` that is an array, a string, a number or null counts nothing for the line, and the line's key is not
  remembered, so a later line of the same message can count;
- a line without a `requestId` or a `message.id` of letters, digits and `_.-` is not counted;
- a count past the largest 64-bit integer stops at it.

Each entry of `models` is `{"model","fast","long","input","output","cache_read","cache_write_5m","cache_write_1h"}`: one
entry per model, fast mode (`usage.speed` is `fast`) and long prompt (input, cache writes and cache reads over 100,000
tokens together). `model` is empty for a line that names none or whose name is not a plain id, and for every model past
the first 32 groups. A cache write counts as 1-hour as far as `usage.cache_creation` says so, and as 5-minute for the
rest. A message without tokens adds no entry.

### opencode-session

OpenCode tells no program which session a terminal is in; it only names the session on screen in the terminal's title:
`OC | <title>`, a title of more than 40 UTF-16 units cut to 37 and an ellipsis, and `OpenCode` on the start screen and for
a session with no name yet. `TITLE` is that text. The answer (exit 0) is a line, and the database's path on the next:

- `session <id>`: exactly one session of the whole database, sub-agents' included, is shown by the title;
- `several`: more than one is, whatever their folders;
- `none`: the start screen.

`unknown schema` stands alone for a database of another shape, and `can't tell` for everything else: a title no session
has, a process of another user, no database, or a process told to use another server (`--server`). The database is the
process's own: `OPENCODE_DB`, else `opencode/opencode.db` below `XDG_DATA_HOME` or `HOME/.local/share`; a place that is not
absolute is `can't tell`. On Windows the helper's own environment stands for the process's, and `--server` is not seen.

### opencode-rows

`WHERE` is `tail:N` (the newest `N` messages, at most 1000), `before:SEQ:N` (the newest `N` before a position) or
`from:COUNTER:UPDATED:LAST:REVERT`, the first four values of an earlier answer's `C` line, which waits up to `SECONDS`. The
answer is tab-separated records:

- `M seq json`: a message, oldest first, `{"id","type","seq","data","parts":[{"ordinal","data"}]}`, `data` being OpenCode's own
  JSON (`null` when it is not JSON). Only `user`, `assistant`, `compaction`, `idle` and `synthetic` messages and `text` and
  `tool` parts are given; a string over 64 KiB is replaced as in `follow`;
- `C counter updated last revert first earlier`: where to go on, `revert` being the position of the first message the person
  took back (`-`: none), `first` that of the first message given (`-`: none) and `earlier` 1 when more lie before it;
- `R` alone: what was given no longer holds (a message was taken back or put back), so the reader starts again at `tail`.

A message changes in place while a turn runs, so one given before can come again: it replaces the earlier one. `BUDGET`
stops a page after the message that crosses it, counting from the newest. A wait that found nothing prints nothing. Exit 3:
the database is not there or of another shape.

The database is opened read-only. OpenCode adds a migration every few days, most of them for other tables, so a schema is
known when the migration that made a message's parts rows of their own has run and every statement of the helper compiles
against it. An authorizer refuses every table and column but the listed ones (`src/opencode/store.rs`): the same file holds
OpenCode's sign-ins. SQLite itself updates the `-shm` file beside the database, where readers of a WAL mark their place.

### opencode-sessions

Prints a line of JSON for each session OpenCode started in `FOLDER` (as it is named, or where a link leads), newest first and
at most `COUNT` (1 to 100): `{"id","title","updated","asked"}`, `title` being `null` for a session with no name yet, `updated`
the time of its last change in milliseconds and `asked` the first 200 characters of what the person last wrote there, `null`
for none. A sub-agent's session is left out. Exit 3 as for `opencode-rows`.

### codex-session

Three facts tell the session, the first that is there:

1. What Codex told herdr-core, read as `pi-session` reads Pi's: `<codex> resume <id>`, from version 0.176.1 on, once the first message is written. Codex tells nothing while it may write to its own program (full access), on Windows, and when npm installed it. The file is looked for below `~/.codex/sessions` in the day the id says it was made on and the days beside it.
2. The files the process has open (`/proc/<pid>/fd` on Linux, `libproc` on macOS, nothing on Windows): `thread-writer-locks/<id>.lock` from the start of a session and its file from the first message on. A sub-agent's session, whose first line names the one that started it, does not count. A session left with `/new` stays open for 60 seconds.
3. `TITLE`, the title of its terminal without the activity drawn before it. By default it is `<name> | <folder>`, a name of more than 48 characters cut to 45 and `...`, and only the folder for a session with no name yet. The names are the lines of `session_index.jsonl` beside `sessions` (read up to 8 MiB). It tells the one session that had the name, among those the process has open, or among all for a process with none open.

A process with no session open stands for the one it started that has, as npm's `node` does. Anything else is `can't tell`, as just after `/new`, when two sessions are open and the title is the folder; below it come the folder `sessions` and the id of each session open, a line each, followed by ` empty` for one with no message yet.

### codex-sessions

One JSON object a line: `id`, `title` (null without a name in `session_index.jsonl`), `updated` in milliseconds, `asked` (the start of what the person last wrote, null for none) and `file`. The first line of a session's file holds its folder, so at most the 1,000 files changed last are read; 3,000 sessions of other folders take 50 ms.

### gemini-session

Gemini tells no program which conversation it is in, and holds no file open. The answer comes from the files of the folder the process runs in, `~/.gemini/tmp/<name>` (`GEMINI_CLI_HOME` of the process instead of its home; the name is in `projects.json`), when only one fits:

1. The conversation it opened first: the one of the id it was started with, the one that says it was resumed then, or the only one opened within 30 seconds of its start. It opens it some 8 seconds after its start, and later when it asks to sign in or to trust the folder. One that can only be another Gemini process's is left out.
2. The one `/clear` led to. `logs.json` holds each `/clear` with the id of the process's first conversation, and the next one is opened at once. After `/resume` nothing tells, until the next `/clear`.

Anything else is `can't tell`, below it the folder `tmp` and the id of each conversation that fits, a line each, followed by ` empty` when nobody wrote in any of them; `none empty` stands for one that has no file. `another <time>` stands for one that nothing names, which the process went to at that time, in milliseconds. That happens when two Geminis start in a folder within 30 seconds of each other and nobody wrote yet. A Gemini that starts removes every conversation of the folder nobody wrote in, another terminal's too, and the first message then makes the file again without its first line: the id is then the start of it, the part in the file's name. On Windows nothing is told, as neither the folder nor the start of a process is read there. An ask takes 3 to 11 ms.

### gemini-sessions

One JSON object a line, as `codex-sessions`; `title` is the summary Gemini writes of an earlier conversation, null without one.

### copilot-session

Prints the session id and its file's path on two lines, or `no transcript yet <session id>`, or `can't tell` (exit 0 in each
case), from the first of two facts that tells it:

1. What Copilot told herdr-core, read as `pi-session` reads Pi's: `copilot --resume=<id> [flags]`. Copilot 1.0.129 tells it
   with the first message, on `/resume` and on a start with `--resume`, and takes it back on `/new` and `/clear`.
   A program has no way to tell a core that runs as root.
2. The sessions the process holds, by `<home>/session-state/<id>/inuse.<pid>.lock`: the only one, else the one the title
   names. `<name> - GitHub Copilot` is the one session of that `name` in its `workspace.yaml`; the bare `GitHub Copilot` is
   the one with no message and the newest lock. A lock older than the process is of another one that had its number.

`<home>` is `COPILOT_HOME` of the process, else its `~/.copilot`; the file is `<home>/session-state/<id>/events.jsonl`, made
with the first message. For a Copilot that npm installed, the process asked about is the `node` that started it, so the
processes it started are asked about too.

### grok-session

Prints the session id and its file's path on two lines, and `window <tokens>` below them once Grok told the size of the
model's context, or `no transcript yet <session id>`, or `can't tell` (exit 0 in each case). Grok 1.0.116 tells herdr-core no
session; what it writes for itself tells it:

1. `<home>/active_sessions.json`, the sessions each process has open, with its pid and its start, from the moment they are.
   A process with one is in that one.
2. Of several, the one the log `<home>/logs/unified.jsonl` tells last of the process, in a line of `grok-pager`:
   `session.create.done` (a start, `/new`), `session.load.done` (`--resume`, `-c`), `session.resume.ended` that `succeeded` or
   `focused_existing` (`/resume`), or a message typed, which is `prompt.enqueue` and then at once `prompt.drain`. At most the
   last 4 MiB of the log are read, the last 64 KiB first.

Going to another open session by `Ctrl+[`, `Ctrl+]` or the dashboard is written nowhere, so the answer is the one before it
until the next message.

`<home>` is `GROK_HOME` of the process, else its `~/.grok`; the file is `<home>/sessions/<folder>/<id>/updates.jsonl`, made with
the first message, where the folder is named after the path the session works in. The size is `contextWindowTokens` of the
`signals.json` beside it, written at the end of a turn. The processes the one asked about started are asked about too.

### antigravity-session

Prints the conversation's id and its file's path on two lines, or `no transcript yet <id>`, or `can't tell` (exit 0 in each
case). Antigravity CLI 1.6.4 (`agy`) tells herdr-core no conversation; the lock it has open tells it:
`<app>/presence/<id>.lock`, held for the conversation on screen from its first message on, and changed at once for the
next one's on `/clear`, which has no message yet, `/resume` and `/fork`. A lock that no process holds is left of an agy that
ended and counts for nothing. The file is `<app>/brain/<id>/.system_generated/logs/transcript_full.jsonl`.

A process with no lock open is in a conversation nobody wrote in yet: below `can't tell` stand the folder
`~/.gemini/antigravity-cli/brain`, of the process's `HOME`, and `another empty`. One that works through a shared server
(started with `--server`, or with `sharedServer` in `<app>/settings.json`) is `can't tell` alone, since the server may hold the
lock. That mode needs an account, so it was not measured. Two locks open at once are `can't tell` too.

### goose-session

Prints the session's id and the database's path on two lines; or `can't tell`, below it the database, where there is one, and the
id of each session that fits, newest first; or `unknown schema`. Exit 0 in every case. The database is
`<data>/sessions/sessions.db`, `<data>` being `data` in `GOOSE_PATH_ROOT` of the process, else `goose` in its `XDG_DATA_HOME`, else
its `~/.local/share/goose`. Measured on goose 1.64.0, which makes a session in its folder less than a second after its start:

1. A process started anew, or with `--fork`, is in the one session made in its folder within 5 seconds of its start.
2. One started with `--resume` is in the session of the id, the name or the path it was given; else in the one written since it
   started among those made before it, since goose writes in it at once.
3. A session made in that folder later may be the process's own, by `/new`, which goose writes nowhere. It is another goose's
   when the log of that one (`<state>/logs/cli`) says it started within the 5 seconds before. With one that no log explains the
   answer is `can't tell`, with `newer` on the line before the ids: the process may have left the session it was in.

Nothing is told on Windows, where neither the folder nor the start of a process is read.

### goose-rows

The arguments and the records are those of `opencode-rows`. A message's `seq` is its row's number, and its JSON is
`{"id","role","at","content","metadata"}`, the last two being goose's own JSON. goose writes a message once, whole, so `from`
gives those after `LAST`; `/clear` deletes them all, which is told as `R`. Each read goes by the messages' key: 6 ms with
1,000 messages and with 200,000. The schema is known when every statement of the helper compiles against it, and an
authorizer refuses every column but the listed ones (`src/goose/store.rs`).

### goose-sessions

As `opencode-sessions`; `title` is `null` for a session goose has not named.

### crush-session

Prints the session's id and the database's path on two lines; or `can't tell`, below it the database and `another empty` for a
process in a conversation with no message yet; or `can't tell` alone; or `unknown schema`. Exit 0 in every case. The session is the
one of the command Crush told herdr-core to bring it back with, read as `pi-session` reads Pi's: `crush [--data-dir <folder>]
[--prompt <file>]... --session <id>`, with no `--session` from the start on and after `ctrl+n`, until a message. A command with
any other option, as `--host`, is not told. Each project has its database, `crush.db`, in the folder `--data-dir` names, else
`CRUSH_DATA_DIR` of the process, else the `data_dir` of the project in `projects.json`, which is in `CRUSH_GLOBAL_DATA`, else
`crush` in its `XDG_DATA_HOME`, else its `~/.local/share/crush`. The session is told only when the database holds it. Measured
on Crush 1.2.1; not tried on macOS or Windows.

### crush-rows

The arguments and the records are those of `opencode-rows`. A message's `seq` is its row's number, and its JSON is
`{"id","role","at","model","summary","session","parts"}`: `at` in seconds, `summary` whether it is the summary of a compaction,
`session` the figures of the whole session at that moment (`{"prompt","completion","cost"}`), and `parts` Crush's own
`{"type","data"}`, with the JSON it keeps as a text given as JSON. A text the person pasted, which Crush keeps as a file when it is
long, is a text part, and the bytes of any other file are left out. Crush writes a message again while it grows, so `from` gives
the messages after `LAST` and, of the 64 latest, those written since the last second given; the last message gone, as when a
compaction is undone, is told as `R`. A look costs 6 to 11 ms with 1,000 messages and with 100,000, the start of the process
included. The schema is known by the last migration of 1.2.1, while every statement of the helper compiles against it, and an
authorizer refuses every column but the listed ones (`src/crush/store.rs`).

### hermes-session

`hermes-session PID` prints two lines: the id of the session Hermes process `PID` is in and the database it is kept in. The
session is the one of the command Hermes told herdr-core to bring it back with, read as `pi-session` reads Pi's:
`hermes -p <profile> --cli|--tui [options] --resume <id>`. With no `--resume` the session is not saved yet, and the answer is
`can't tell`, the database and `another empty`. Each profile has its database, `state.db`: in `~/.hermes` for `default`, else in
`~/.hermes/profiles/<profile>`. Hermes tells no command while its data is anywhere else. The session is told only when the
database holds it. Measured on Hermes 1.1.2; not tried on macOS or Windows.

### hermes-rows

`hermes-rows` answers as `opencode-rows` does, with one line for each message:
`{"role","at","finish","kind","note","summary","session","callId","tool","calls","content"}`. `kind` and `note` say what the
message is when it is not the plain words of its role, `session` holds the figures of the whole session at that moment
(`{"model","input","output","cacheRead","cacheWrite","cost"}`), each call is `{"id","name","input"}`, and what a tool answered is
given as JSON when it is. A compaction puts away the messages the model is not given any more and writes those it keeps again:
each is given once, at its first place, and the summary where it was written (`summary` is true). Messages taken back are not
given, and are a reset for one that waits; when Hermes writes a message again, `from` gives the latest 64 again. The query uses
the session's index, so a call costs the messages it gives and not those of the session. A database whose schema is older than
the known one, or whose tables the queries do not fit, is `unknown schema`. The authorizer refuses every column but the listed
ones (`src/hermes/store.rs`).

### kimi-session

Prints the session id and its file's path on two lines, or `can't tell` (exit 0 in both cases), from what Kimi told herdr-core,
read as `pi-session` reads Pi's: `kimi -r session_<uuid>`. Kimi Code 2.11.1 tells it with the first message, on `/sessions` and
on `/fork`, and takes it back on `/new` and `/clear`. A program has no way to tell a core that runs as root.

`<home>` is `KIMI_CODE_HOME` of the process, else its `~/.kimi-code`; the file is
`<home>/sessions/<project>/<id>/agents/main/wire.jsonl`. The project's folder is not told, so each is looked in for the id; an id
in two of them is `can't tell`.

### command-code-session

Prints the session id and its file's path on two lines, `no transcript yet <session id>` before the first answer, or
`can't tell` (exit 0 in every case). Command Code tells herdr-core no session; each one keeps a record of itself in
`~/.commandcode/session-messages/<endpoint>.json`, so that the sessions of a machine can message each other: written half a
second after the start, again every five seconds and as soon as the session changes, and removed at the end. The home is the
process's own.

- The record must name the process, or one it started, and be named after its own id. One that a killed process left names a
  number another process may have by now: a record that starts more than a second before the process is passed over.
- A record that is closing, over 8 KiB, a symlink or not of the shape known is passed over. With `CMD_SESSION_MESSAGES=0` there
  is none, and the answer is `can't tell`.
- The file is `~/.commandcode/projects/<folder>/<id>.jsonl`. The folder is not told, so each is looked in for the id.

Measured on Command Code 1.100.3; not tried on macOS or Windows.

### pi-session

Prints the session id and then its file's path on two lines, or the single line `can't tell` (exit 0 in both cases), from
what Pi itself told herdr-core. Pi 1.7 or newer reports the command that resumes its current session to its terminal
(OSC 7577) when the first message is written, on `/new`, `/resume` and a fork, and takes it back on `/quit`; herdr-core
0.1.23 keeps the last one of each process in `<state>/herdr-core/<core>/terminals.json`, at
`terminals.<id>.resume.words.<pid>.record`. `<state>` is `XDG_STATE_HOME` when it is absolute, else `HOME` plus
`/.local/state`, both the helper's own.

- Every core's file is read (a regular file of at most 32 MiB, no symlink; one that is not of the shape known is passed
  over). The record must name the pid as its `owner`, on Linux with the start time of `/proc/<pid>/stat` (field 22) and a
  process of the helper's own user, and have no `gone_since`. How herdr-core writes a start time on macOS and Windows is
  not known, so there it is not compared. Two records that differ are `can't tell`.
- `resume` also holds a token that lets a program speak for the terminal. The helper reads no field but the ones named
  here, and prints only the id and the path.

### pig-session, omp-session and prime-session

They answer as `pi-session` does, from the same record. Each agent reports in words of its own:

- PiG 0.9.6: `pig --session <id> [flags]`, as Pi, with its files below `~/.pig/agent/sessions`; nothing before the first
  message and after `/new`.
- oh-my-pi 19.8.15: `<program> --restore <file> [flags]`, the program being the path it was started by; no `--restore`
  before the first message, and the next file at once on `/new`, `/resume` and `/fork`.
- Prime 0.10.10: `prime-agent --resume <file>` from its start; no file while it shows its list of sessions.
- The command must be `pi [--agent-dir DIR] [--session-dir DIR] --session <id or file>`, and what follows is not read (Pi
  repeats there the flags it was started with). A session named by its absolute path is that file. An id, which must be a
  UUID, is the one file `<time>_<id>.jsonl` of `--session-dir`, else of `sessions/<project>` below `--agent-dir` or
  `HOME/.pi/agent`, where `<project>` is the reported folder's path as Pi writes it (`/home/me/x` is `--home-me-x--`).
  No such file, or two, is `can't tell`, and so is a file `follow` would refuse.

### bind

Reads `<config folder>/sessions/<pid>.json` by name and answers only when every fact agrees. The answer is two lines,
the session id and then the transcript's path, with a third, `opened <ms>`, when the session file's `startedAt` says when
that `claude` was opened, in milliseconds since 1970; or a single line, `no transcript yet <session id>` or `can't tell` (exit 0
in every case):

```
11111111-2222-4333-8444-555555555555
/home/me/.claude/projects/-work/11111111-2222-4333-8444-555555555555.jsonl
```

```
no transcript yet 11111111-2222-4333-8444-555555555555
```

The second form is printed only when every fact below agrees (the owner, the start time, the session file and a UUID
session id) and no project folder, or no `projects` folder at all, holds `<id>.jsonl` yet: a Claude Code started with a session id writes no transcript
before its first message. The caller asks again later and gets the two lines once the file exists.

- The config folder is `ROOT` when given (absolute, no control character). Without it, it comes from the process's own
  environment: `CLAUDE_CONFIG_DIR` when the process has it (it must be absolute; a relative or empty one is `can't
  tell`, never replaced by `HOME`), else `HOME` plus `/.claude`. Only those two variables are read, only from the first
  1 MiB of `/proc/<pid>/environ` (an entry the cap cuts is dropped; macOS reads them differently, below), only when `/proc/<pid>` belongs to the helper's own
  user, and they are never printed. `/proc/<pid>` is opened once and `stat` and `environ` are read through that open
  folder, so the owner check and the reads are about one process even if its pid is reused meanwhile. The config
  folder must be an absolute folder (no control character) with a `projects` folder, checked before any file under
  it is read.
- The session file's `pid` must be the asked one, its `procStart` must equal field 22 of `/proc/<pid>/stat` (on macOS,
  the `ps` start text, below; on Windows, the process's creation time, below), and its
  `sessionId` must be a UUID.
- A process can show a background job rather than a session of its own, and then the answer is the session of the
  job's worker, never the process's own. Two things show a job: a session file with a `parkedJobId` (a Claude Code
  client parked on the job keeps the `sessionId` it held before, with `kind` interactive), and no session file at all
  with the command line `<program> attach <job id>`, where the program's name is `claude` and the command line is
  those three arguments (a `claude attach` writes no session file; its command line is read from `/proc/<pid>/cmdline`,
  through the open folder, only for a process of the helper's own user, at most 64 KiB). A job id is 1 to 64 ASCII
  letters, digits or dashes; a `parkedJobId` that is anything else is `can't tell`. The worker is the one process of
  the helper's own user (each candidate's `/proc/<pid>` is opened once and its owner and `stat` read through it), among
  the pids of the process table (`/proc`'s numbered folders; on macOS `ps -A -o pid=,uid=`), whose `sessions/<pid>.json` (read by name, the folder never listed) has `kind` `bg`, that `jobId`,
  its own `pid` and a `procStart` that matches the process, and a UUID `sessionId`; its transcript is found as below,
  and `no transcript yet <worker's session id>` is told when it is not written yet. A job with no such process, or
  with more than one, is `can't tell`, and so is a candidate of another user, of another job, of `kind` interactive
  or whose start does not match (it is not counted). The table is read only when a process names a job; a plain Claude
  Code costs what it did before. On Windows there is no scan, so a parked or attached process is `can't tell`.
- The transcript is `<config folder>/projects/<folder>/<id>.jsonl`, read by name in each project folder of `projects`;
  a symlink as a project folder or as the transcript is not followed. A session with the file in two project folders,
  or with a file of that name that is not a plain transcript, or with a symlink among the project folders (which may
  hide it) or a project folder that cannot be opened, is `can't tell`; the caller asks again later. A session with no
  such file at all is `no transcript yet`, and so is one whose config folder has no `projects` folder, which a fresh
  config folder lacks until its first transcript. A `projects` that is a symlink or a file, or that cannot be read, is
  `can't tell`.
- A plugin that does not know the `no transcript yet` line reads it as an answer it did not expect, which it already
  treats as a temporary `can't tell` and asks again at its next ask, so a plugin and a helper of different versions
  still work together. The plugin of this version also asks again at its next ask, and tells the caller which session
  it is waiting for. (The older plugin answers a repeated ask from memory for up to 10 seconds first.)

#### On macOS

There is no `/proc`, so the same facts come from `ps` and `sysctl`, both for a process of the helper's own user only (any
other, or one that is not running, is `can't tell`):

- Owner and start: `/bin/ps -o uid=,lstart= -p PID`, run by absolute path with an argument array. The owner must be
  the helper's user, checked before the environment is read and again at every `ps` run. `procStart` must be the start
  text `ps` gives under any one of three settings, tried in this order until one matches: (1) `LC_ALL=C` and
  `TZ=UTC`; (2) `LC_ALL=C` and the process's own `TZ`; (3) the process's own `LC_ALL`, `LC_TIME`, `LANG` and `TZ`.
  `ps` runs with only the variables of the setting, so one the process does not have is absent, never inherited from
  the helper. The texts are compared word for word with runs of spaces counted as one (`ps` pads a one-digit day with
  two spaces); a second off is `can't tell` under every setting. The owner is read through `ps` and the start time as
  text, rather than from `sysctl`'s `kinfo_proc`, because that structure's offsets cannot be checked without a Mac.
- Environment: `sysctl` `KERN_PROCARGS2` (`{CTL_KERN, 49, pid}`) is first asked how many bytes the process's arguments
  and environment take, then read in a buffer of exactly that size. The most it will read is `ARG_MAX` (1 MiB) plus the
  4 bytes of the argument count. The kernel refuses a `KERN_PROCARGS2` read of more than that with `EINVAL` (xnu
  `bsd/kern/kern_sysctl.c`, `sysctl_procargsx`), which is why the size is asked first and a buffer larger than it is
  never offered; a process with more is `can't tell`. The arguments are skipped and only the
  first 1 MiB of the environment is read, as on Linux (an entry the cap cuts is dropped), keeping only
  `CLAUDE_CONFIG_DIR`, `HOME`, `TZ`, `LC_ALL`, `LC_TIME` and `LANG` (a name that only starts with one of them, such as
  `LANGUAGE`, is not), never printed. The last four are read even when `ROOT` is given, because the start text depends
  on them. A process whose `argv[0]` is empty loses its first environment entry, which fails safe; Claude Code's is never
  empty. The two calls into the system's C library (`sysctl` and `getuid`) are the crate's only `unsafe` code, declared
  by hand because the crate has no `libc` dependency.
- The process table is `/bin/ps -A -o pid=,uid=` (absolute path, argument array, empty environment), keeping the helper's own
  user's lines; the arguments of a process with no session file are read with the same `KERN_PROCARGS2` call, owner
  checked first, for `<program> attach <job id>` only. Each worker candidate then goes through the owner and start
  checks above.
- The config folder and everything after it work as on Linux.

A system binary such as `/bin/sleep` hands over its environment like any other process of the same user (a step test
of `bind_macos` asserts it on a macOS runner).

Not tested: whether the shipped Claude Code binary is restricted. The XNU reading is that the kernel leaves the
environment of a restricted (`CS_RESTRICT`) process out of the buffer, and then binding without a `ROOT` would answer
`can't tell` for it. To check on a Mac, run `codesign -dv --verbose=4 "$(command -v claude)"` and look at the `flags`
line: `0x800` is restrict.

Premise, not yet checked against a real macOS session file: Claude Code writes `procStart` there as the text of
`ps -o lstart=` for its own pid (for example `Mon Nov 23 05:12:03 2026`), written under one of the three settings above.
That it is this text is taken from two third-party projects that read the same file (kt81/banto issue 6,
minchenlee/flockbook pull request 34); which locale and zone it is written in is not known (banto's issue guesses
`LC_ALL=C TZ=UTC` from strings in the Linux and Windows binaries, while a Mac's own `ps` prints in the inherited locale
and zone), hence the three. If a real file matches none of them, macOS binding answers `can't tell` for every process
until the settings are changed.

Where the tests run: the parsers (the `KERN_PROCARGS2` buffer, the `ps` line, the start comparison) are plain unit tests
that run everywhere. The macOS code is also tested one step at a time on a real process (in `bind_macos`): what `ps` prints and how it is read,
the owner, what `sysctl` answers, the argument count and path at the start of its buffer, the variables in it, and the
whole `start_and_root`, so a failing run names the step. The `bind` tests of `tests/cli.rs` and `tests/hardening.rs`
use a child (`sleep` on Linux, the test program run again to hold still on macOS, so that no binary outside the build is
needed) and its start as
the system reports it (field 22 of `stat` on Linux, `ps -o lstart=` on macOS); the `/proc` stand-in tests and the test
that starts a process with over 1 MiB of environment are Linux only (the macOS cap is a unit test). They run on `ubuntu-24.04` and `macos-15` in `.github/workflows/helper.yml` for every
pull request and push to `main` that touches the helper, and on all five targets in the release workflow. The same workflow runs
the tests on `windows-2025`, where the `bind` tests use a child (the test program run again to hold still) and its creation
time read with `GetProcessTimes` (the config folder from the helper's own `CLAUDE_CONFIG_DIR`, from `USERPROFILE`, and
from a `ROOT` argument; neither variable, a relative one, a creation time one tick off either way, another `pid` in the
file, a process that exited while its handle was open, and a process of another user, where the user SID is changed by a
bit, are `can't tell`); the comparison of the creation time and the choice of the config folder are plain unit tests that
run everywhere. The `/proc` stand-in tests and the macOS tests are skipped there; the symlink tests there
use real symlinks (the runner is an administrator) and a junction test uses `mklink /J`.

#### On Windows

The same facts come from the Windows API, for a process of the helper's own user only (any other, one that is not
running, or one the helper is not allowed to query, is `can't tell`):

- Process: `OpenProcess` with `PROCESS_QUERY_LIMITED_INFORMATION` and nothing more. The process must still be running
  (`GetExitCodeProcess` says `STILL_ACTIVE`, before and after its time is read: a handle keeps an exited process
  readable, so a process that exited while the handle was open is `can't tell`). Its token is opened with
  `OpenProcessToken`, its user SID read with `GetTokenInformation` (`TokenUser`) and compared with the helper's own
  with `EqualSid`. The SID is read only after its 8-byte header is checked to lie inside the buffer the call filled, and
  its length is checked to end inside it too (a plain function, tested on every system). Every handle is closed on every path. A call that fails, such as the access denied that an elevated
  Claude Code gives, is `can't tell`.
- Start: `procStart` must be the process's creation time as `GetProcessTimes` gives it: the raw `FILETIME` (100 ns ticks
  since 1601) as one unsigned decimal number, compared as text, so a value off by one tick, empty, signed, with a leading
  zero or a space, not a number, or over the largest 64-bit integer is `can't tell`.
- Config folder: `ROOT` when given. Without it, the helper's own environment: `CLAUDE_CONFIG_DIR` when it has it (it must
  be absolute; a relative or empty one is `can't tell`, never replaced by `USERPROFILE`), else `USERPROFILE` plus
  `\.claude`; neither set is `can't tell`. No other process's environment or memory is read, because no documented
  call returns it; so a Claude Code started with a `CLAUDE_CONFIG_DIR` that only its own shell had is `can't tell`
  unless the caller gives `ROOT`. The `\` is the system's own separator, as everywhere in the helper.
- The transcript and everything after it work as on Linux.

Premise, taken from another project that reads the same file and checked there on a real machine (kt81/banto,
`crates/banto-io/src/status/probe.rs`: the three live `sessions/<pid>.json` `procStart` values were bit-for-bit equal to
their processes' creation FILETIMEs), not yet checked against the shipped Claude Code here: if a real file does not
match, Windows binding answers `can't tell` for every process.

`PID` is a plain number from 1 to 4194304 (Linux's largest `pid_max`, which also covers macOS), or on Windows, where a process id is a
32-bit number, from 1 to 4294967295; anything else, or a `ROOT` that is not absolute, is exit 2.

## Paths

A transcript path must be `ROOT/<folder>/<uuid>.jsonl`, `ROOT/<folder>/<uuid>/subagents/agent-<id>.jsonl` or, as Pi names
its sessions, `ROOT/<folder>/<time>_<uuid>.jsonl` (its `<folder>` may hold any character but `/`, `\` and `:`), with no
control character, under an absolute `ROOT` that exists. A name that does not have that shape, including any path with
`..`, is exit 2. The parts are told apart by the system's own separator, `/` on Unix and `\` on Windows, so the same check
serves both: on Windows a path written with `/` is not under a root written with `\` and is exit 2, and a `\` on Unix is
part of a name.

The path is resolved again every time a file is opened, including every look while `follow` waits: it must still resolve
under the root to a path of one of those shapes (relative to the root's real path) and be a regular file, and the
open refuses a symlink as the last name (`O_NOFOLLOW`) and never waits on a named pipe (`O_NONBLOCK`). On Windows the open
refuses a reparse point as the last name (`FILE_FLAG_OPEN_REPARSE_POINT`, then `FILE_ATTRIBUTE_REPARSE_POINT` on the opened
file), which covers a symlink and a junction, as exit 3; a folder on the way that is a reparse point is resolved first and
refused when it leaves the root. The refusal covers every reparse point, so a file that Windows marks as one for another
reason (a cloud-sync placeholder, for example) is refused too; a transcript under Claude Code's config folder is not expected
to be one, and this is a known limit. A file or a folder
swapped for a symlink that leaves the root after the call started ends the call with exit 3 and reads nothing from the
target. A symlink that stays under the root is followed only when it points to another transcript of the same shape; one that
points to any other file under the root is exit 3.

## Exit codes

- 0: answered;
- 2: an argument was refused before anything was read;
- 3: a path is missing, is not a regular file, is a symlink or (on Windows) a reparse point at its last name, or once
  symlinks are resolved leaves the root or is not a transcript's name;
- 4: an I/O error after the arguments were accepted.

## Build and test

```sh
cargo test --locked --manifest-path src/plugins/agents/helper/Cargo.toml
cargo clippy --locked --manifest-path src/plugins/agents/helper/Cargo.toml --all-targets -- -D warnings
cargo build --locked --release --manifest-path src/plugins/agents/helper/Cargo.toml
```

The tests drive the built binary with arguments in and output and exit status out (`tests/cli.rs`), and against files
that change under it and the usage counting rules (`tests/hardening.rs`). `target/` is not committed.

## What ships and where it is installed

A release builds the binary on a runner of each OS and CPU, after `cargo test --locked` passes there on the same target
(`.github/workflows/release.yml`, job `helper`, Rust 1.99.1):

| Target | Runner |
| --- | --- |
| `x86_64-unknown-linux-musl` | `ubuntu-24.04` |
| `aarch64-unknown-linux-musl` | `ubuntu-24.04-arm` |
| `x86_64-apple-darwin` | `macos-15-intel` |
| `aarch64-apple-darwin` | `macos-15` |
| `x86_64-pc-windows-msvc` | `windows-2025` |

The Linux targets and the Windows one are linked statically (`-C target-feature=+crt-static`, so the `.exe` needs no Visual C++
runtime); only x86-64 is built for Windows. The release places the binaries in
`build/agents/helper/<target>/reader-helper` (`reader-helper.exe` for Windows, with no mode set) at the repository root and
writes `build/agents/helper/manifest.json`, which names each binary by its target, the `.exe` under `x86_64-pc-windows-msvc`:

```json
{ "version": "0.1.0", "binaries": { "<target>": { "sha256": "…", "size": 436120 } } }
```

The npm package ships `build/agents/helper/` only, never the crate's sources or `target/`; `build/` is built and never committed.
`bin/install-files` of the agents plugin checks every binary against the manifest (sha256 and size), then copies them to

```
<app home>/helpers/reader-helper/<version>/<target>/reader-helper        (mode 0755)
<app home>/helpers/reader-helper/<version>/x86_64-pc-windows-msvc/reader-helper.exe    (no mode set)
<app home>/helpers/reader-helper/<version>/manifest.json
```

A target's folder holds `reader-helper` or, for the Windows target, `reader-helper.exe`; the install checks and copies whichever
is there under its own name, and the package ships both patterns (`build/agents/helper/*/reader-helper` and
`build/agents/helper/*/reader-helper.exe`).

A mismatch, a manifest that names a target `build/agents/helper/` lacks or a binary it does not list refuses the whole install before
anything is written, as does a symlink anywhere under `<app home>/helpers/`. The version folder is built beside its final
place and swapped in whole, so a failed copy leaves the earlier folder or none, never a mix. A `build/agents/helper/` with no binary installs the mods and says no helper was installed. `--without agents`
installs none. Nothing goes under `<app home>/mods/`, which Herdr loads.

For development, `sh bin/build` builds this machine's target with its own cargo into `build/agents/helper/<target>/` (cargo's own
files go to `build/agents/helper-target/`, so nothing built is written under `src/plugins/`) and writes the
manifest for the binaries `build/agents/helper/` holds: the musl target of the host's CPU when its standard library is installed
(`rustup target add x86_64-unknown-linux-musl`), otherwise the host's target. SQLite is C, so the static build needs
`musl-gcc` (musl-tools) or, without it, Docker, in whose pinned Rust image the crate is built; with neither, the host's
target is built. `bin/build --manifest` rewrites only the
manifest. `npm run install:files` in the agents plugin runs the build when cargo is on `PATH` and otherwise installs
without a helper, saying so.

## How the plugin runs it

The plugin's helper runner (`src/plugins/agents/src/helper/runner.ts`) runs the helper once per call. On this computer it
starts the binary the installer put in the app home, as a program of its own. On another machine it first checks the
copy in the user's own folder, and when there is none (or it differs) sends the binary for that machine's system and CPU
beside the terminal with `hc put`, checks its sha256 against the manifest, installs it and runs it. What the runner asks
a machine for its system and CPU, and how it installs there, depends on the system.

### On a Unix machine (Linux and macOS)

`uname -s -m` is started as a program of its own, and the install, check and run are `sh -c` scripts, which take every
value as an argument and never as text. The binary lives in `$HOME/.cache/herdr-workspaces/reader-helper/<version>-<first
16 digits of its sha256>/reader-helper`, in folders that only the user can open.

### On a Windows machine (x86-64)

Nothing is run through a shell: `exec` starts a program directly, so the runner starts `powershell.exe` and the helper
itself, never `cmd.exe` or `sh`.

- **System and CPU.** `uname` is tried first; where it cannot start, fails, or is the Unix shell that comes with Git for
  Windows (it answers `MINGW…`, `MSYS…` or `CYGWIN…`) or another Windows port (`Windows_NT`, `WindowsNT`), `powershell.exe` is asked for `$env:OS` and the operating
  system's architecture. `Windows_NT X64` has the `x86_64-pc-windows-msvc` binary; any other answer, ARM64 included, is "can't
  read conversations on this machine". Herdr's `hc` reports no system, which is why the runner asks.
- **Passing values.** The script of every PowerShell exec is a constant text, given after `-Command`. PowerShell reads
  everything after `-Command` as more script text, so a value (a path with a space or an apostrophe, a `$`, a backtick,
  a leading dash) is never given as itself: each arrives as `v` and the hexadecimal digits of its UTF-8 bytes, which the
  language reads as one plain word, and the script turns it back into text. A script prints a path the same way.
- **Where it lives.** `%LOCALAPPDATA%\herdr-workspaces\reader-helper\<version>-<first 16 digits of its sha256>\reader-helper.exe`.
  The install resets the access to the `reader-helper` folder and the version folder with `icacls /reset`, then gives each
  `/inheritance:r /grant:r` for the user and SYSTEM only, both with full control inherited by what is inside.
- **Check, one exec.** Prints the binary's path and exits 0 when none of the folders on the way or the file is a symlink or
  junction, the owner is the user, SYSTEM or the administrators, the two folders have no entry but the user's and SYSTEM's
  with inheritance off, the file has none but theirs, and `Get-FileHash` gives the sha256 the manifest lists. Otherwise it
  exits 97 (not installed) or 99 (it could not tell, saying why on standard error). It writes nothing.
- **Run, another exec.** The helper is started at the path the check printed, with the helper's arguments as they are. Later
  runs start it at once, with no check, until a start fails, which asks for a check again. The time between the check and
  the run is safe because only the user and SYSTEM can write the folder.
- **Install, one exec after the send.** The landed path from `hc put --json` has to be a drive path (`C:\…` or `C:/…`, not
  `C:name` or a UNC path). The script copies the landed file to a temporary name inside the restricted folder, checks the
  copy with `Get-FileHash`, and moves it into place; then the helper is started as above. It exits 96 for another hash and
  99 for a landed path that is no drive path, a link in the way, a folder of another user or a file it cannot write. The
  landed file and the temporary file are removed in every case, and nothing is placed after a failure.

The PowerShell and `icacls` commands are tested for real on `windows-2025` (job `windows-scripts` in
`.github/workflows/helper.yml`, file `src/plugins/agents/tests-heavy/helper/windows-scripts.test.ts`, which a Unix machine skips):
a matching hash installs and runs a stand-in program, a differing one is refused with nothing left, a folder or landing
path with a space and an apostrophe works, a copy whose bytes changed or a folder opened to another account is replaced and
closed again, a junction in the way is refused, and the folders list only the user and SYSTEM with no inherited entry.

The plugin sends a pid above Linux's largest (4194303) to the helper only when the terminal's machine is a Windows one.
