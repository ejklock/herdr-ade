#!/bin/bash
# Runs in the chat's Docker harness (run.sh opencode-chat): the chat on a terminal that runs OpenCode 2.4.4, on the fake model
# server. OpenCode names the session on screen only in its terminal's title, so the fake server names the first session One
# session and the two after it both Another session. The accessibility tree names no text of the conversation, so what
# the chat follows is read from the reader helper's own arguments, and the drawn conversation is in the shots.
# Each fact prints one `fact:` line and is a check of the run's report (/out/report.md); a fact that does not hold prints `FAIL:`
# and fails its section, which skips the sections that wait on it. The predictions, written before the first run:
#   1. The pane header offers the chat button on OpenCode's terminal.
#   2. Turned into the chat on the start screen, the pane shows the input card, and no session is followed.
#   3. The first message, typed in the card, reaches OpenCode, which runs its tool and answers; once OpenCode names the
#      session, the chat follows it.
#   4. After `/new` typed in the card the chat follows nothing; the next message starts another session, which it follows.
#   5. A third session, named as the second one, is not told from it: the chat follows neither and lists the three sessions
#      of the folder.
#   6. The session pressed in the list is the one followed, also after the pane went to the terminal and back; another one
#      can be chosen in its place, and Back leaves it as it is.
#   7. The toggle gives the pane back to OpenCode's terminal, whose screen shows the last answer.
#   8. At a command that runs for ten minutes, the card's Stop ends OpenCode's turn. The app's own stop, one Esc, does not.
# Shots go to /out/opencode-chat/shots, the log to /out/opencode-chat/opencode-chat-proof.log. The report ends with the count
# of passed, failed and skipped checks.
# shellcheck disable=SC2329 # each check and its helpers run through unit and wait_for, which shellcheck cannot follow
set -uo pipefail
# shellcheck source=agent-env.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/agent-env.sh
# shellcheck source=report.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/report.sh
V=0.1.21
DATABASE=$HOME/.local/share/opencode/opencode.db
# shellcheck disable=SC2034 # read by chat-lib.sh
MODE=opencode-chat SERVER=opencode2
prepare_agent() {
  git init -q /work
  mkdir -p /tmp/bin
  ln -s /opt/opencode2/bin/opencode /tmp/bin/opencode
}
# shellcheck source=chat-lib.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/chat-lib.sh

# rows <sql>: the rows of a query over OpenCode's database, opened read-only, their values separated by spaces.
rows() {
  python3 -I -c 'import sqlite3, sys
for row in sqlite3.connect("file:%s?mode=ro" % sys.argv[1], uri=True).execute(sys.argv[2]): print(*row)' "$DATABASE" "$1" 2> /dev/null
}
# choice_named <session>: the name of the session's row in the list: its title, when it last changed and what was last asked.
choice_named() {
  local at
  at=$(rows "select time_updated / 1000 from session_v2 where id = '$1'")
  echo "$(rows "select title from session_v2 where id = '$1'"), $(date -d "@$at" +%H:%M), $2"
}
newest_session() { rows "select id from session_v2 order by time_created desc limit 1"; }
# named_sessions <count>: true once OpenCode has that many sessions, the newest one answered and named.
named_sessions() {
  [ "$(rows 'select count(*) from session_v2')" = "$1" ] \
    && [ "$(rows "select type from session_message where session_id = '$(newest_session)' order by seq desc limit 1")" = idle ] \
    && title_is "OC | $2"
}
# followed: the sessions the reader helper follows now, one a line.
followed() { pgrep -af 'reader-helper opencode-rows' | grep -oE 'ses_[0-9A-Za-z]+' | sort -u; }
start_opencode() {
  start_agent OpenCode opencode '["/tmp/bin/opencode"]' "Fake model"
  wait_for "the title of the start screen" 30 title_is OpenCode || harness_fails "the title is $(probe_now "JSON.stringify(d.terminals.map(t => t.title))")"
}
setup "OpenCode takes input in a terminal" start_opencode
unit "the pane header offers the chat on an OpenCode terminal" check_button OpenCode
unit "the chat opens on an OpenCode that has no conversation yet" --needs "the pane header offers the chat on an OpenCode terminal" open_chat OpenCode

first_message() {
  local session
  say "$PROMPT"
  wait_for "OpenCode's answer in a named session" 60 named_sessions 1 "One session" || { hc read "$TERM_ID" >&2; shot 03-no-answer.png; check_fails "OpenCode did not answer the message typed in the card, or did not name its session: $(rows 'select id, title from session_v2') $(probe_now "JSON.stringify(d.terminals.map(t => t.title))")"; }
  session=$(newest_session)
  fact "the message typed in the card reached OpenCode, which ran its tool, answered and named the session"
  wait_for "the chat to follow $session" 15 follows_only "$session" || { shot 03-not-followed.png; check_fails "the chat follows '$(followed)', not $session"; }
  wait_for "the card to be idle" 30 card_idle || check_fails "the card did not go back to Send"
  shot 03-first-answer.png
  fact "the chat follows the session OpenCode shows, $session"
}
unit "the first message goes to OpenCode and its conversation is shown" --needs "the chat opens on an OpenCode that has no conversation yet" first_message

after_new() {
  local first session
  first=$(newest_session)
  say "/new"
  wait_for "OpenCode's start screen" 30 title_is OpenCode || { hc read "$TERM_ID" >&2; check_fails "OpenCode did not go back to its start screen"; }
  wait_for "the chat to follow nothing" 20 follows_only "" || { shot 04-still-followed.png; check_fails "the chat still follows $(followed)"; }
  wait_for "the card to be idle" 30 card_idle || check_fails "the card did not go back to Send after /new"
  shot 04-after-new.png
  row_shown "Choose a conversation" || check_fails "the empty chat does not offer to choose a conversation"
  fact "after /new the chat shows an empty conversation, offers to choose one and follows nothing"
  say "$PROMPT"
  wait_for "OpenCode's answer in a second session" 60 named_sessions 2 "Another session" || { hc read "$TERM_ID" >&2; check_fails "OpenCode did not answer in a second, named session"; }
  session=$(newest_session)
  [ "$session" != "$first" ] || check_fails "the second message went to the first session"
  wait_for "the chat to follow $session" 15 follows_only "$session" || { shot 05-not-followed.png; check_fails "the chat follows '$(followed)', not $session"; }
  sleep 1
  shot 05-second-session.png
  fact "the chat follows the second session, $session"
}
unit "the chat follows OpenCode to a new conversation" --needs "the first message goes to OpenCode and its conversation is shown" after_new

AGAIN="Once more."
same_title() {
  local session asked
  say "/new"
  wait_for "OpenCode's start screen" 30 title_is OpenCode || check_fails "OpenCode did not go back to its start screen"
  wait_for "the card to be idle" 30 card_idle || check_fails "the card did not go back to Send after /new"
  say "$PROMPT $AGAIN"
  wait_for "OpenCode's answer in a third session" 60 named_sessions 3 "Another session" || { hc read "$TERM_ID" >&2; check_fails "OpenCode did not answer in a third session named as the second"; }
  wait_for "the chat to take the card away" 15 card_gone || { shot 06-still-a-card.png; check_fails "the chat still shows a card, though two sessions have the title"; }
  # The helper's last wait on the session before ends by itself, up to 15 s after the chat left it.
  wait_for "the chat to follow nothing" 20 follows_only "" || { shot 06-still-followed.png; check_fails "the chat follows $(followed), though two sessions have the title"; }
  for session in $(rows "select id from session_v2 order by time_created"); do
    asked=$PROMPT
    [ "$session" != "$(newest_session)" ] || asked="$PROMPT $AGAIN"
    wait_for "the row of $session" 15 row_shown "$(choice_named "$session" "$asked")" || { shot 06-no-row.png; check_fails "the list has no row '$(choice_named "$session" "$asked")'"; }
  done
  shot 06-same-title.png
  fact "two sessions of one title: the chat shows no card, follows neither and lists the folder's three sessions"
}
unit "two sessions of one title are not told apart" --needs "the chat follows OpenCode to a new conversation" same_title

choose_session() {
  local third second
  third=$(newest_session)
  second=$(rows "select id from session_v2 order by time_created desc limit 1 offset 1")
  choose_conversations OpenCode "$(choice_named "$third" "$PROMPT $AGAIN")" "$third" "$(choice_named "$second" "$PROMPT")" "$second"
}
unit "a person chooses the conversation OpenCode does not tell" --needs "two sessions of one title are not told apart" choose_session

unit "the toggle gives the pane back to OpenCode's terminal" --needs "the chat opens on an OpenCode that has no conversation yet" back_to_terminal OpenCode
unit "Stop ends OpenCode's turn" --needs "the toggle gives the pane back to OpenCode's terminal" stop_turn OpenCode

echo "opencode-chat proof: done"
report_end
