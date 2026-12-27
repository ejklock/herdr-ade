# Antigravity conversation fixtures

Each `.jsonl` is a conversation's `transcript_full.jsonl` as Antigravity CLI 1.6.4 wrote it from its terminal screen in the
Docker harness image of `test/agents` (`herdr-chat-s0b`), with no network and no account, against a small fake model server
that answers each message with fixed calls. It ran in a terminal of `herdr-core`, and `hc send` typed each message. Nothing was
changed. The folders `/tmp/work` and `/tmp/home` of the container are the only paths in them, and they hold no user name and no
key (checked with `grep`). Only these files were copied out: the application's folder may hold sign-in material.

- `tools.jsonl`: a command; two at once, the second exits with 3; `write_file`; `edit_file`, and one that finds nothing; two
  `read_file`, one of a file that is not there; `update_steps`; an error Antigravity told the model; a request the model's server
  refused; `sleep 600`, stopped with Esc.
- `background.jsonl`: a form, answered; a command sent to the background, which ends after its turn; a long output.
- `two-at-once.jsonl`: two commands in the background, one that exits with 7; two sub-agents; a command that prints nothing;
  text added to a file; an answer stopped while it came.
- `sub-agent.jsonl`: a sub-agent's own conversation.
- `usage.jsonl`: answers of a server that tells cached and reasoning tokens; a file written over; an edit in several places; a
  search of the web; an answer stopped half way.
- `refused.jsonl`: commands not allowed, by the option and by Esc; a form, skipped.
- `rewound.jsonl`: a forked conversation after `/rewind`.
- `usage-json-1.6.1.json`: what `agy usage --json` printed with an account of Google, with no data of the account.

## How they were made

`~/.gemini/antigravity-cli/settings.json` holds `{"modelProvider":"gemini","trustedWorkspaces":["/tmp/work"]}`, the variable
`GOOGLE_GEMINI_BASE_URL` names the fake server and the model's key is any text.

## What was seen of the file

- It is written at its end only. `/rewind` leaves what it takes back, and gives the numbers of its steps again.
- The results of a step's calls are the steps right after it, in the order asked, whichever ended first.
- A command in the background keeps its first result. Its end, and a sub-agent's, is a later message of the system.
- A refusal and a stop are written alike. A request the model's server refused is not written at all.
- `/fork` starts a file with what comes after it.
