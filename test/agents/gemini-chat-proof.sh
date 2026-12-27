#!/bin/bash
# Runs in the chat's Docker harness (run.sh gemini-chat): the chat on a terminal that runs Gemini CLI 0.74.1 as npm installs
# it, on the fake model server. Gemini tells Herdr neither its conversation nor what it is doing, so the chat has the files
# Gemini writes and the mark its terminal's title starts with to go by. Approvals are on, as Gemini starts by default; it
# runs commands it knows to be safe without asking, `echo` among them, so its tool here is a `printf`. The
# accessibility tree names no text of the conversation, so what the chat follows is read from the reader helper's own
# arguments, and the drawn conversation is in the shots.
# Each fact prints one `fact:` line and is a check of the run's report (/out/report.md); a fact that does not hold prints `FAIL:`
# and fails its section, which skips the sections that wait on it. The predictions, written before the first run:
#   1. The pane header offers the chat button on Gemini's terminal.
#   2. Turned into the chat before the first message, the pane shows the input card on the conversation Gemini opened.
#   3. The first message, typed in the card, reaches Gemini, which asks to run its tool.
#   4. While it asks, a message typed in the card is not sent: its Enter would approve the command. The command is still
#      unanswered after it.
#   5. Allowed in the terminal, the command runs, Gemini answers and the card takes messages again.
#   6. The usage of the terminal is Gemini's: its tokens and its context window.
#   7. After `/clear` typed in the card the chat follows the conversation Gemini opened then, and its first message.
#   8. After `/resume` nothing tells which conversation Gemini is in: the chat follows none and lists the folder's.
#   9. The conversation pressed in the list is the one followed, also after the pane went to the terminal and back; another
#      one can be chosen in its place, and Back leaves it as it is.
#  10. The next `/clear` tells it again, over the choice, and the toggle gives the pane back to Gemini's terminal.
#  11. At a command that runs for ten minutes, the card's Stop ends Gemini's turn. It asks to run it first.
# Shots go to /out/gemini-chat/shots, the log to /out/gemini-chat/gemini-chat-proof.log. The report ends with the count of
# passed, failed and skipped checks; the exit is 1 when one failed or was skipped, 0 when all passed.
# shellcheck disable=SC2329 # each section below runs through unit and setup
set -uo pipefail
# shellcheck source=agent-env.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/agent-env.sh
# shellcheck source=report.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/report.sh
V=0.1.21
KEPT=$HOME/.gemini/tmp
# shellcheck disable=SC2034 # read by chat-lib.sh
MODE=gemini-chat SERVER=gemini
prepare_agent() {
  mkdir -p /tmp/bin
  ln -s /opt/gemini/node_modules/.bin/gemini /tmp/bin/gemini
}
# shellcheck source=chat-lib.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/chat-lib.sh

# session_at <n>: the file of the nth conversation, 1 being the one opened last, by the time its first line holds.
session_at() {
  node -e 'const fs = require("fs");
const opened = process.argv.slice(2).map((file) => [JSON.parse(fs.readFileSync(file, "utf8").split("\n")[0]).startTime ?? "", file]);
console.log(opened.sort().reverse()[process.argv[1] - 1]?.[1] ?? "")' "$1" "$KEPT"/*/chats/session-*.jsonl 2> /dev/null
}
sessions() { find "$KEPT" -path '*/chats/session-*.jsonl' -type f 2> /dev/null | wc -l; }
has_sessions() { [ "$(sessions)" = "$1" ]; }
# choice_named <file> <asked>: the name of the conversation's row in the list: Gemini names none, so the word for that, when
# it last changed and what was last asked.
choice_named() { echo "Unnamed conversation, $(date -r "$1" +%H:%M), $2"; }
answered() { grep -qF 'Done: fake-tool-ok' "$1"; }
title_starts() { probe_holds "d.terminals.some(t => t.address === \"$TERM_ID\" && t.title.startsWith('$1'))"; }
titles() { probe_now "JSON.stringify(d.terminals.map(t => t.title))"; }
# followed: the conversation files the reader helper follows now, one a line.
followed() { pgrep -af 'reader-helper follow' | grep -oE "$KEPT/[^ ]+[.]jsonl" | sort -u; }

start_gemini() {
  start_agent Gemini gemini '["/tmp/bin/gemini"]' "Type your message"
  wait_for "Gemini's first conversation" 30 has_sessions 1 || harness_fails "Gemini opened no conversation"
}
setup "Gemini takes input in a terminal" start_gemini
unit "the pane header offers the chat on a Gemini terminal" check_button Gemini
unit "the chat opens on a Gemini nobody wrote to yet" --needs "the pane header offers the chat on a Gemini terminal" open_chat Gemini "$(session_at 1)"

# asked_to_run <message>: types a message in the card that has Gemini ask for its tool.
asked_to_run() {
  say "$1"
  wait_for "Gemini to ask" 60 title_starts ✋ || { hc read "$TERM_ID" >&2; shot 03-not-asked.png; check_fails "Gemini did not ask to run its tool: $(titles)"; }
}
# allow <file>: allows the command in the terminal and waits for the answer in the conversation's file.
allow() {
  hc keys "$TERM_ID" enter > /dev/null
  wait_for "Gemini's answer in $1" 60 answered "$1" || { hc read "$TERM_ID" >&2; check_fails "Gemini did not answer in $1"; }
  wait_for "Gemini to be ready" 30 title_starts ◇ || check_fails "Gemini is not ready: $(titles)"
}

UNSENT="Not while it asks"
first_message() {
  local file
  file=$(session_at 1)
  asked_to_run "$PROMPT"
  sleep 1
  shot 03-asks.png
  fact "the message typed in the card reached Gemini, which asks to run its tool"
  say "$UNSENT"
  sleep 3
  shot 04-not-sent.png
  title_starts ✋ || { hc read "$TERM_ID" >&2; check_fails "a message typed while Gemini asks answered it: $(titles)"; }
  if answered "$file" || screen_has "$TERM_ID" "$UNSENT"; then check_fails "a message typed while Gemini asks reached its terminal"; fi
  fact "a message typed while Gemini asks is not sent, and the command stays unanswered"
  xdotool key ctrl+a BackSpace
  allow "$file"
  wait_for "the chat to follow $file" 30 follows_only "$file" || { shot 05-not-followed.png; check_fails "the chat follows '$(followed)', not $file"; }
  sleep 2
  shot 05-first-answer.png
  fact "allowed in the terminal, the command ran and the chat follows the answer in ${file##*/}"
}
unit "the first message goes to Gemini, and none while it asks for an approval" --needs "the chat opens on a Gemini nobody wrote to yet" first_message

usage_shown() {
  wait_for "Gemini's usage" 45 probe_holds "Object.entries(d.usage ?? {}).some(([terminal, u]) => terminal === \"$TERM_ID\" && u.agent === 'gemini' && u.tokens !== null && u.tokens.input + u.tokens.output > 0 && u.context !== null)" || { shot 05-no-usage.png; check_fails "no usage of Gemini: $(probe_now "JSON.stringify(d.usage)")"; }
  fact "the usage of the terminal is what Gemini recorded: $(probe_now "JSON.stringify([d.usage[\"$TERM_ID\"].tokens, d.usage[\"$TERM_ID\"].context])")"
}
unit "the usage of a Gemini terminal is what Gemini recorded" --needs "the first message goes to Gemini, and none while it asks for an approval" usage_shown

# cleared <count>: types /clear in the card, which leaves Gemini with that many conversations, the newest one followed.
cleared() {
  local file
  say "/clear"
  wait_for "a new conversation" 20 has_sessions "$1" || { hc read "$TERM_ID" >&2; check_fails "/clear opened no conversation: $(sessions)"; }
  file=$(session_at 1)
  wait_for "the chat to follow $file" 60 follows_only "$file" || { shot 06-not-followed.png; check_fails "after /clear the chat follows '$(followed)', not $file"; }
  wait_for "the card to be idle" 30 card_idle || check_fails "the card did not go back to Send after /clear"
}

SECOND="Second one. $PROMPT"
after_clear() {
  local file
  cleared 2
  shot 06-after-clear.png
  fact "after /clear the chat follows the conversation Gemini opened"
  file=$(session_at 1)
  asked_to_run "$SECOND"
  allow "$file"
  sleep 2
  shot 07-second-conversation.png
  fact "the next message goes to the second conversation, ${file##*/}"
}
unit "the chat follows Gemini to a new conversation" --needs "the first message goes to Gemini, and none while it asks for an approval" after_clear

resumed() {
  local n row
  say "/resume"
  wait_for "the chat to follow nothing" 60 follows_only "" || { hc read "$TERM_ID" >&2; shot 08-still-followed.png; check_fails "after /resume $(followed) is still followed"; }
  hc keys "$TERM_ID" escape > /dev/null
  wait_for "the chat to take the card away" 30 card_gone || { shot 08-still-a-card.png; check_fails "the chat still shows a card, though nothing tells the conversation"; }
  for n in 1 2; do
    row=$(choice_named "$(session_at "$n")" "$([ "$n" = 1 ] && echo "$SECOND" || echo "$PROMPT")")
    wait_for "the row '$row'" 20 shown_after_a_move "$row" || { shot 08-no-row.png; check_fails "the list has no row '$row'"; }
  done
  shot 08-listed.png
  fact "after /resume the chat follows nothing and lists the folder's two conversations"
}
unit "after /resume the conversation is not told" --needs "the chat follows Gemini to a new conversation" resumed

choose_session() {
  local second first
  second=$(session_at 1) first=$(session_at 2)
  choose_conversations Gemini "$(choice_named "$second" "$SECOND")" "$second" "$(choice_named "$first" "$PROMPT")" "$first" 2
}
unit "a person chooses the conversation Gemini does not tell" --needs "after /resume the conversation is not told" choose_session

told_again() {
  cleared 3
  fact "the next /clear tells the conversation again, over the choice"
  asked_to_run "$PROMPT"
  allow "$(session_at 1)"
  shot 10-told-again.png
}
unit "a /clear tells the conversation again" --needs "a person chooses the conversation Gemini does not tell" told_again
unit "the toggle gives the pane back to Gemini's terminal" --needs "a /clear tells the conversation again" back_to_terminal Gemini
unit "Stop ends Gemini's turn" --needs "the toggle gives the pane back to Gemini's terminal" stop_turn Gemini title_starts ✋

echo "gemini-chat proof: done"
report_end
