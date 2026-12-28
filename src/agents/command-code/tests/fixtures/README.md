# Command Code session fixtures

Each file is a session's `~/.commandcode/projects/tmp-work/<id>.jsonl` as Command Code 1.100.3 wrote it from its terminal screen
in a container of the Docker harness image of `test/agents` (`herdr-chat-s0b`), with no network and no account, against a small
fake model server that answers each message with fixed calls. Command Code ran in a terminal of `herdr-core`; `hc send` typed
each message and `hc keys` each key. The only change is in `compact.jsonl`, where a sentence repeated thousands of times to fill
the context is repeated twice. The folder `/tmp/work` of the container is the only path in them, and they hold no user name and no
key (checked with `grep`).

- `tools.jsonl`: a command; two at once, the second exits with 3; a file written, read and written over; an edit; `grep`, `glob`
  and `read_directory`; an edit of a file that is not there; `search_tools`; an answer after thoughts; a command in the background;
  a sub-agent; two requests the model's server refused.
- `asked.jsonl`: a command refused twice; a question answered; a plan begun.
- `stopped.jsonl`: a message sent while a command ran (`steering`); a command stopped with Esc; an answer stopped half way, which
  the file never tells; a message sent on after the turn (`followup`); `/rename`.
- `rewound.jsonl`: a session after `/rewind` to its second message, whose answers stay in the file beside the branch gone on with.
- `compact.jsonl`: two tools the model has no longer; `/compact`.

## How they were made

`~/.commandcode/config.json` is `{"withoutAccount":true}`, what Command Code writes when the person chooses, at its sign-in, to go
on with a provider of their own. `~/.commandcode/providers.json` names that provider, with `api` `openai-completions`, the
`baseURL` of the fake server, `apiKey` false and the model with its `contextWindow`. It was started as
`command-code --local-only --trust -m fake/fake-model`, with `--yolo` for all but `asked.jsonl`.

## What was seen of the file

- It is written at its end only, a step at a time: the person's message, the answer and the results of its tools come together
  when the last of them is over. A turn stopped in the middle of an answer is not told until the next one.
- A result has no mark for a failure. The usage of a request counts its cached tokens in `inputTokens` too.
- `usage.costUsd` is told only when Command Code knows the model's price, as it does not here; its place and name are read from the
  code of 1.100.3.
