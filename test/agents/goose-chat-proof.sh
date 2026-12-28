#!/bin/bash
# Runs in the chat's Docker harness (run.sh goose-chat): the chat on a terminal that runs goose 1.64.0, on the fake model
# server, with goose asking before it runs a tool. goose keeps every session in one database, and nothing it tells another
# program names the one of a terminal. The accessibility tree names no text of the conversation, so what the chat follows is read
# from the reader helper's own arguments, and the drawn conversation is in the shots.
# Each fact prints one `fact:` line and is a check of the run's report (/out/report.md); a fact that does not hold prints `FAIL:`
# and fails its section, which skips the sections that wait on it. The predictions, written before the first run:
#   1. The pane header offers the chat button on goose's terminal.
#   2. Turned into the chat before any message, the pane shows the input card and follows the session goose made as it started.
#   3. The first message, typed in the card, reaches goose, which asks to run its tool; a message typed meanwhile is not sent.
#      Allowed in the terminal, the command runs and goose answers.
#   4. The usage of the terminal is goose's: its tokens and the model, with no size of the context.
#   5. A second goose started in the same folder leaves the chat on the session of the first.
#   6. A message typed while goose works is not typed into its terminal, where goose would join it to others or lose it: it waits
#      in the chat, and goes out once the card's Stop ended the turn.
#   7. After `/clear` the chat is an empty one of the same session.
#   8. After `/new` more than one session may be the terminal's: the chat follows none and lists those of the folder.
#   9. The session pressed in the list is the one followed, also after the pane went to the terminal and back; another one
#      can be chosen in its place, and Back leaves it as it is.
#  10. The toggle gives the pane back to goose's terminal.
# Shots go to /out/goose-chat/shots, the log to /out/goose-chat/goose-chat-proof.log. The report ends with the count of passed,
# failed and skipped checks.
# shellcheck disable=SC2329 # each check and its helpers run through unit and wait_for, which shellcheck cannot follow
set -uo pipefail
# shellcheck source=agent-env.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/agent-env.sh
# shellcheck source=report.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/report.sh
V=0.1.21
DATABASE=$HOME/.local/share/goose/sessions/sessions.db
# shellcheck disable=SC2034 # read by chat-lib.sh
MODE=goose-chat SERVER=goose
# goose reads its key from the environment, and a terminal does not inherit the app's.
prepare_agent() {
  mkdir -p /tmp/bin
  cat > /tmp/bin/goose << EOF
#!/bin/bash
export GOOSE_DISABLE_KEYRING=1 OPENAI_API_KEY=fake-key-for-the-fake-model-server
exec /opt/goose/goose "\$@"
EOF
  chmod 755 /tmp/bin/goose
}
# shellcheck source=chat-lib.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/chat-lib.sh

# rows <sql>: the rows of a query over goose's database, opened read-only, their values separated by spaces.
rows() {
  python3 -I -c 'import sqlite3, sys
for row in sqlite3.connect("file:%s?mode=ro" % sys.argv[1], uri=True).execute(sys.argv[2]): print(*row)' "$DATABASE" "$1" 2> /dev/null
}
# sessions: the ids of the sessions, the one made last first.
sessions() { rows "select id from sessions where session_type = 'user' order by created_at desc, rowid desc"; }
has_sessions() { [ "$(sessions | wc -l)" = "$1" ]; }
# messages <session> <text>: how many of its messages hold the text.
messages() { rows "select count(*) from messages where session_id = '$1' and content_json like '%$2%'"; }
holds() { [ "$(messages "$1" "$2")" -ge "${3:-1}" ]; }
# choice_named <session> <what was last asked>: the name of the session's row in the list.
choice_named() {
  local at name
  at=$(rows "select strftime('%s', updated_at) from sessions where id = '$1'")
  name=$(rows "select name from sessions where id = '$1'")
  [ "$name" != "CLI Session" ] || name="Unnamed conversation"
  echo "$name, $(date -d "@$at" +%H:%M), $2"
}
# followed: the sessions the reader helper follows now, one a line.
followed() { pgrep -af 'reader-helper goose-rows' | grep -oE 'sessions[.]db [0-9A-Za-z_-]+' | cut -d' ' -f2 | sort -u; }
state_is() { probe_holds "d.terminals.some(t => t.address === \"$TERM_ID\" && JSON.stringify(t.status ?? '').includes('$1'))"; }
states() { probe_now "JSON.stringify(d.terminals.map(t => [t.title, t.status]))"; }

start_goose() {
  start_agent goose goose '["/tmp/bin/goose","session"]' "goose is ready"
  wait_for "goose's own session" 20 has_sessions 1 || harness_fails "goose made no session as it started"
  FIRST=$(sessions)
}
setup "goose takes input in a terminal" start_goose
unit "the pane header offers the chat on a goose terminal" check_button goose
# FIRST is read when the check runs: the start above sets it.
open_first() { open_chat goose "$FIRST"; }
unit "the chat opens on a goose nobody wrote to yet" --needs "the pane header offers the chat on a goose terminal" open_first

# turn_over: goose has ended its turn, and the chat, which looks at the status once a second, has seen it.
turn_over() {
  wait_for "goose to be done" 30 state_is "done" || check_fails "goose did not end its turn: $(states)"
  sleep 2
  wait_for "the card to be idle" 30 card_idle || check_fails "the card did not go back to Send"
}
# asked_to_run <message>: types a message in the card that has goose ask for its tool.
asked_to_run() {
  say "$1"
  wait_for "goose to ask" 60 state_is blocked || { hc read "$TERM_ID" >&2; shot 03-not-asked.png; check_fails "goose did not ask to run its tool: $(states)"; }
}
UNSENT="Not while it asks"
first_message() {
  asked_to_run "$PROMPT"
  sleep 1
  shot 03-asks.png
  fact "the message typed in the card reached goose, which asks to run its tool"
  say "$UNSENT"
  sleep 3
  shot 04-not-sent.png
  state_is blocked || { hc read "$TERM_ID" >&2; check_fails "a message typed while goose asks answered it: $(states)"; }
  if screen_has "$TERM_ID" "$UNSENT"; then check_fails "a message typed while goose asks reached its terminal"; fi
  fact "a message typed while goose asks is not sent, and the command stays unanswered"
  xdotool key ctrl+a BackSpace
  hc keys "$TERM_ID" enter > /dev/null
  wait_for "goose's answer in $FIRST" 60 holds "$FIRST" "Done: fake-tool-ok" || { hc read "$TERM_ID" >&2; check_fails "goose did not answer in $FIRST"; }
  turn_over
  follows_only "$FIRST" || wait_for "the chat to follow $FIRST" 15 follows_only "$FIRST" || check_fails "the chat follows '$(followed)', not $FIRST"
  shot 05-first-answer.png
  fact "allowed in the terminal, the command ran and the chat follows the answer in $FIRST"
}
unit "the first message goes to goose, and none while it asks for an approval" --needs "the chat opens on a goose nobody wrote to yet" first_message

usage_shown() {
  wait_for "goose's usage" 45 probe_holds "Object.entries(d.usage ?? {}).some(([terminal, u]) => terminal === \"$TERM_ID\" && u.agent === 'goose' && u.model === 'fake-model' && u.context === null && u.tokens !== null && u.tokens.input + u.tokens.output > 0)" || { shot 05-no-usage.png; check_fails "no usage of goose: $(probe_now "JSON.stringify(d.usage)")"; }
  fact "the usage of the terminal is what goose recorded: $(probe_now "JSON.stringify([d.usage[\"$TERM_ID\"].model, d.usage[\"$TERM_ID\"].tokens, d.usage[\"$TERM_ID\"].costUsd])")"
}
unit "the usage of a goose terminal is what goose recorded" --needs "the first message goes to goose, and none while it asks for an approval" usage_shown

# The binding is asked again every 30 seconds at the latest.
second_goose() {
  hc run --keep --bg --cwd /work -- /tmp/bin/goose session > /dev/null 2>&1 || harness_fails "the second goose did not start"
  wait_for "the session of the second goose" 30 has_sessions 2 || harness_fails "the second goose made no session"
  sleep 35
  wait_for "the chat to follow $FIRST" 15 follows_only "$FIRST" || { shot 06-second-goose.png; check_fails "with a second goose in the folder the chat follows '$(followed)', not $FIRST"; }
  card_idle || on_screen Send || check_fails "with a second goose in the folder the chat shows no card"
  fact "a second goose in the same folder leaves the chat on $FIRST"
}
unit "a second goose in the folder does not take the chat away" --needs "the first message goes to goose, and none while it asks for an approval" second_goose

LATER="And what came after that?"
held_message() {
  asked_to_run "$HELD"
  hc keys "$TERM_ID" enter > /dev/null
  wait_for "the long command to run" 30 held_runs || { hc read "$TERM_ID" >&2; check_fails "goose does not run the long command"; }
  wait_for "goose to work" 20 state_is working || check_fails "goose does not say it works: $(states)"
  say "$LATER"
  sleep 3
  shot 06-waits.png
  if screen_has "$TERM_ID" "$LATER"; then check_fails "a message typed while goose works reached its terminal"; fi
  fact "a message typed while goose works waits in the chat"
  timeout 60 python3 /agents/atspi.py press Stop 30 || check_fails "Stop could not be pressed"
  wait_for "the message that waited in $FIRST" 45 holds "$FIRST" "$LATER" || { hc read "$TERM_ID" >&2; shot 07-not-sent.png; check_fails "the message that waited did not go out after Stop"; }
  if held_runs > /dev/null; then check_fails "the long command still runs after Stop"; fi
  wait_for "goose's answer to it" 60 holds "$FIRST" "Done: fake-tool-ok" 2 || { hc read "$TERM_ID" >&2; check_fails "goose did not answer the message that waited"; }
  turn_over
  shot 07-sent-after-stop.png
  fact "Stop in the card ends goose's turn, and the message that waited goes out then"
}
unit "a message typed while goose works waits for the end of the turn, which Stop ends" --needs "a second goose in the folder does not take the chat away" held_message

no_messages() { [ "$(messages "$FIRST" "")" = 0 ]; }
after_clear() {
  say "/clear"
  wait_for "goose to clear $FIRST" 30 no_messages || { hc read "$TERM_ID" >&2; check_fails "/clear left $(messages "$FIRST" "") messages"; }
  wait_for "the card to be idle" 30 card_idle || check_fails "the card did not go back to Send after /clear"
  wait_for "the chat to follow $FIRST" 20 follows_only "$FIRST" || check_fails "after /clear the chat follows '$(followed)', not $FIRST"
  sleep 1
  shot 08-after-clear.png
  fact "after /clear the chat is an empty one of the same session"
}
unit "the chat is empty after /clear" --needs "a message typed while goose works waits for the end of the turn, which Stop ends" after_clear

AGAIN="Once more."
after_new() {
  say "$PROMPT $AGAIN"
  wait_for "goose to ask" 60 state_is blocked || { hc read "$TERM_ID" >&2; check_fails "goose did not ask to run its tool after /clear"; }
  hc keys "$TERM_ID" enter > /dev/null
  wait_for "goose's answer" 60 holds "$FIRST" "Done: fake-tool-ok" || check_fails "goose did not answer after /clear"
  turn_over
  say "/new"
  wait_for "the session of /new" 30 has_sessions 3 || { hc read "$TERM_ID" >&2; check_fails "/new made no session: $(sessions)"; }
  wait_for "the chat to take the card away" 45 card_gone || { shot 09-still-a-card.png; check_fails "the chat still shows a card, though several sessions may be the terminal's"; }
  # The usage asks every 30 seconds, and the helper's last wait ends by itself up to 15 seconds after.
  wait_for "the chat to follow nothing" 50 follows_only "" || { shot 09-still-followed.png; check_fails "the chat follows $(followed), though several sessions may be the terminal's"; }
  wait_for "the row of $FIRST" 20 shown_after_a_move "$(choice_named "$FIRST" "$PROMPT $AGAIN")" || { shot 09-no-row.png; check_fails "the list has no row '$(choice_named "$FIRST" "$PROMPT $AGAIN")'"; }
  shot 09-after-new.png
  fact "after /new the chat shows no card, follows nothing and lists the folder's sessions"
}
unit "after /new the chat asks which conversation it is" --needs "the chat is empty after /clear" after_new

choose_session() {
  local newest
  newest=$(sessions | head -1)
  hc send "$TERM_ID" "Second one. $PROMPT" > /dev/null 2>&1
  wait_for "goose to ask" 60 state_is blocked || { hc read "$TERM_ID" >&2; check_fails "goose did not ask to run its tool after /new"; }
  hc keys "$TERM_ID" enter > /dev/null
  wait_for "goose's answer in $newest" 60 holds "$newest" "Done: fake-tool-ok" || { hc read "$TERM_ID" >&2; check_fails "goose did not answer in $newest"; }
  wait_for "the row of $newest" 45 shown_after_a_move "$(choice_named "$newest" "Second one. $PROMPT")" || { shot 10-no-row.png; check_fails "the list has no row '$(choice_named "$newest" "Second one. $PROMPT")'"; }
  choose_conversations goose "$(choice_named "$newest" "Second one. $PROMPT")" "$newest" "$(choice_named "$FIRST" "$PROMPT $AGAIN")" "$FIRST"
}
unit "a person chooses the conversation goose does not tell" --needs "after /new the chat asks which conversation it is" choose_session

unit "the toggle gives the pane back to goose's terminal" --needs "the chat opens on a goose nobody wrote to yet" back_to_terminal goose

echo "goose-chat proof: done"
report_end
