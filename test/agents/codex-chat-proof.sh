#!/bin/bash
# Runs in the chat's Docker harness (run.sh codex-chat): the chat on a terminal that runs Codex 0.180.0 as npm installs it, on
# the fake model server. That Codex never tells Herdr its conversation, so the chat has the files the process holds and the
# name in the terminal's title to go by. The accessibility tree names no text of the conversation, so what the chat follows
# is read from the reader helper's own arguments, and the drawn conversation is in the shots.
# Each fact prints one `fact:` line and is a check of the run's report (/out/report.md); a fact that does not hold prints `FAIL:`
# and fails its section, which skips the sections that wait on it. The predictions, written before the first run:
#   1. The pane header offers the chat button on Codex's terminal.
#   2. Turned into the chat before the first message, the pane shows the input card, and no session is followed.
#   3. The first message, typed in the card, reaches Codex, which runs its tool and answers; the chat follows its file.
#   4. The usage of the terminal is Codex's: its tokens and its context window.
#   5. After `/new` typed in the card the chat is an empty one that offers to choose a conversation; the next message starts
#      another session, which the chat follows by the name in the title.
#   6. A third session with the first one's name is not told from it while Codex holds both (config.toml keeps it so): the chat follows neither and lists the three.
#   7. The session pressed in the list is the one followed, also after the pane went to the terminal and back; another one
#      can be chosen in its place, and Back leaves it as it is.
#   8. The toggle gives the pane back to Codex's terminal, whose screen shows the last answer.
#   9. At a command that runs for ten minutes, the card's Stop ends Codex's turn.
# /work is no git repository: in one, Codex asks where a new conversation should run, in a menu it does not report.
# Shots go to /out/codex-chat/shots, the log to /out/codex-chat/codex-chat-proof.log. The report ends with the count of
# passed, failed and skipped checks.
# shellcheck disable=SC2329 # each check and its helpers run through unit and wait_for, which shellcheck cannot follow
set -uo pipefail
# shellcheck source=agent-env.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/agent-env.sh
# shellcheck source=report.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/report.sh
V=0.1.21
SESSIONS=$HOME/.codex/sessions
# shellcheck disable=SC2034 # read by chat-lib.sh
MODE=codex-chat SERVER=codex
prepare_agent() {
  mkdir -p /tmp/bin
  ln -s /opt/codex/node_modules/.bin/codex /tmp/bin/codex
}
# shellcheck source=chat-lib.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/chat-lib.sh

# session_at <n>: the file of the nth session, 1 being the newest; a session's file is named by the time it was made at.
session_at() { find "$SESSIONS" -name '*.jsonl' -type f 2> /dev/null | sort -r | sed -n "$1p"; }
# name_of <file>: the last name Codex gave the session.
name_of() {
  node -e 'const [index, file] = process.argv.slice(1);
const named = require("fs").readFileSync(index, "utf8").trim().split("\n").map((line) => JSON.parse(line)).filter(({ id }) => file.endsWith("-" + id + ".jsonl"));
console.log(named.at(-1)?.thread_name ?? "")' "$HOME/.codex/session_index.jsonl" "$1" 2> /dev/null
}
# choice_named <file> <asked>: the name of the session's row in the list: its title, when it last changed and what was last asked.
choice_named() { echo "$(name_of "$1"), $(date -r "$1" +%H:%M), $2"; }
# answered_and_named <count>: true once Codex has that many sessions, the newest one answered and its name in the title.
answered_and_named() {
  local file
  file=$(session_at 1)
  [ "$(find "$SESSIONS" -name '*.jsonl' -type f | wc -l)" = "$1" ] && grep -qF 'Done: fake-tool-ok' "$file" && [ -n "$(name_of "$file")" ] \
    && probe_holds "d.terminals.some(t => t.address === \"$TERM_ID\" && t.title.endsWith(' | work'))"
}
titles() { probe_now "JSON.stringify(d.terminals.map(t => t.title))"; }
# followed: the session files the reader helper follows now, one a line.
followed() { pgrep -af 'reader-helper follow' | grep -oE "$SESSIONS/[^ ]+[.]jsonl" | sort -u; }

start_codex() { start_agent Codex codex '["/tmp/bin/codex","--no-daemon"]' "Ask Codex to do anything"; }
setup "Codex takes input in a terminal" start_codex
unit "the pane header offers the chat on a Codex terminal" check_button Codex
unit "the chat opens on a Codex that has no conversation yet" --needs "the pane header offers the chat on a Codex terminal" open_chat Codex

first_message() {
  local file
  say "$PROMPT"
  wait_for "Codex's answer in a named session" 60 answered_and_named 1 || { hc read "$TERM_ID" >&2; shot 03-no-answer.png; check_fails "Codex did not answer the message typed in the card, or did not name its session: $(titles)"; }
  file=$(session_at 1)
  fact "the message typed in the card reached Codex, which ran its tool, answered and named the session"
  wait_for "the chat to follow $file" 30 follows_only "$file" || { shot 03-not-followed.png; check_fails "the chat follows '$(followed)', not $file"; }
  wait_for "the card to be idle" 30 card_idle || check_fails "the card did not go back to Send"
  shot 03-first-answer.png
  fact "the chat follows the file Codex writes to, ${file##*/}"
}
unit "the first message goes to Codex and its conversation is shown" --needs "the chat opens on a Codex that has no conversation yet" first_message

usage_shown() {
  wait_for "Codex's usage" 45 probe_holds "Object.entries(d.usage ?? {}).some(([terminal, u]) => terminal === \"$TERM_ID\" && u.agent === 'codex' && u.tokens !== null && u.tokens.input + u.tokens.output > 0 && u.context !== null)" || check_fails "the usage shared for $TERM_ID is not Codex's: $(probe_now 'JSON.stringify(d.usage)')"
  fact "the usage of the terminal is what Codex recorded: $(probe_now "JSON.stringify([d.usage[\"$TERM_ID\"].tokens, d.usage[\"$TERM_ID\"].context])")"
}
unit "the usage of a Codex terminal is what Codex recorded" --needs "the first message goes to Codex and its conversation is shown" usage_shown

# new_conversation: types /new in the card; the usage bar looks for the session every 30 s, so it leaves the old one last.
new_conversation() {
  say "/new"
  wait_for "the title of a conversation with no name" 30 title_is work || { hc read "$TERM_ID" >&2; check_fails "Codex did not start a new conversation: $(titles)"; }
  wait_for "the chat to follow nothing" 60 follows_only "" || { shot 04-still-followed.png; check_fails "after /new $(followed) is still followed"; }
  wait_for "the card to be idle" 30 card_idle || { shot 04-no-card.png; check_fails "the card did not go back to Send after /new"; }
}

SECOND="Second one. $PROMPT"
after_new() {
  local first file
  first=$(session_at 1)
  new_conversation
  shot 04-after-new.png
  row_shown "Choose a conversation" || check_fails "the empty chat does not offer to choose a conversation"
  fact "after /new the chat shows an empty conversation, offers to choose one and follows nothing"
  say "$SECOND"
  wait_for "Codex's answer in a second session" 60 answered_and_named 2 || { hc read "$TERM_ID" >&2; check_fails "Codex did not answer in a second, named session: $(titles)"; }
  file=$(session_at 1)
  [ "$file" != "$first" ] || check_fails "the second message went to the first session"
  wait_for "the chat to follow $file" 30 follows_only "$file" || { shot 05-not-followed.png; check_fails "the chat follows '$(followed)', not $file: $(titles)"; }
  sleep 1
  shot 05-second-session.png
  fact "the chat follows the second session, which the title names, ${file##*/}"
}
unit "the chat follows Codex to a new conversation" --needs "the first message goes to Codex and its conversation is shown" after_new

same_name() {
  local n row
  new_conversation
  say "$PROMPT"
  wait_for "Codex's answer in a third session" 60 answered_and_named 3 || { hc read "$TERM_ID" >&2; check_fails "Codex did not answer in a third, named session: $(titles)"; }
  [ "$(name_of "$(session_at 1)")" = "$(name_of "$(session_at 3)")" ] || harness_fails "the third session is named $(name_of "$(session_at 1)"), not as the first"
  wait_for "the chat to take the card away" 30 card_gone || { shot 06-still-a-card.png; check_fails "the chat still shows a card, though two sessions have the name"; }
  wait_for "the chat to follow nothing" 60 follows_only "" || { shot 06-still-followed.png; check_fails "the chat follows $(followed), though two sessions have the name"; }
  for n in 1 2 3; do
    row=$(choice_named "$(session_at "$n")" "$([ "$n" = 2 ] && echo "$SECOND" || echo "$PROMPT")")
    wait_for "the row '$row'" 15 row_shown "$row" || { shot 06-no-row.png; check_fails "the list has no row '$row'"; }
  done
  shot 06-same-name.png
  fact "two sessions of one name: the chat shows no card, follows neither and lists the folder's three sessions"
}
unit "two sessions of one name are not told apart" --needs "the chat follows Codex to a new conversation" same_name

choose_session() {
  local third second
  third=$(session_at 1) second=$(session_at 2)
  choose_conversations Codex "$(choice_named "$third" "$PROMPT")" "$third" "$(choice_named "$second" "$SECOND")" "$second"
}
unit "a person chooses the conversation Codex does not tell" --needs "two sessions of one name are not told apart" choose_session
unit "the toggle gives the pane back to Codex's terminal" --needs "the chat opens on a Codex that has no conversation yet" back_to_terminal Codex
unit "Stop ends Codex's turn" --needs "the toggle gives the pane back to Codex's terminal" stop_turn Codex

echo "codex-chat proof: done"
report_end
