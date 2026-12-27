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
# Shots go to /out/opencode-chat/shots, the log to /out/opencode-chat/opencode-chat-proof.log. The report ends with the count
# of passed, failed and skipped checks.
# shellcheck disable=SC2329 # each check and its helpers run through unit and wait_for, which shellcheck cannot follow
set -uo pipefail
# shellcheck source=agent-env.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/agent-env.sh
# shellcheck source=report.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/report.sh
V=0.1.21
H=herdr-app-$V
export DISPLAY=:99 XDG_RUNTIME_DIR=/tmp/xdg HERDR_APP_HOME=/tmp/herdr-home
export HC_SOCKET=$XDG_RUNTIME_DIR/herdr-core/default.sock
OUT=/out/opencode-chat
SHOTS=$OUT/shots
DATABASE=$HOME/.local/share/opencode/opencode.db
# shellcheck disable=SC2034 # read by probe-lib.sh
PROBE_LOG=/tmp/pane-probe.log
# shellcheck source=probe-lib.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/probe-lib.sh
rm -rf "$OUT"; mkdir -p "$SHOTS" "$XDG_RUNTIME_DIR" "$HERDR_APP_HOME"
chmod 700 "$XDG_RUNTIME_DIR"
exec > >(tee "$OUT/opencode-chat-proof.log") 2>&1
finish() {
  cp /tmp/app.log "$OUT/app.log" 2> /dev/null
  cp /tmp/server-opencode2.log "$OUT/server.log" 2> /dev/null
  cp "$PROBE_LOG" "$OUT/pane-probe.log" 2> /dev/null
  cp /tmp/install-agents.log "$OUT/install-agents.log" 2> /dev/null
  return 0
}
trap finish EXIT

wait_for() {
  local what=$1 seconds=$2
  shift 2
  for _ in $(seq "$seconds"); do
    "$@" > /dev/null 2>&1 && return 0
    sleep 1
  done
  echo "timed out after ${seconds}s waiting for $what" >&2
  return 1
}
app_do() { "$H" "do" "$@"; }
status_is() {
  $H status | node -e 'const s = JSON.parse(require("fs").readFileSync(0, "utf8")); process.exit(eval(process.argv[1]) ? 0 : 1)' "$1"
}
harness_fails() { echo "harness: $1" >&2; exit 1; }
check_fails() { echo "FAIL: $1" >&2; exit 1; }
field() {
  node -e 'const m = new RegExp("\"" + process.argv[1] + "\"\\s*:\\s*\"([^\"]*)\"").exec(require("fs").readFileSync(0, "utf8")); if (m) console.log(m[1])' "$1"
}
screen_has() { hc read "$1" 2> /dev/null | grep -qF -- "$2"; }
row_box() { timeout $(($2 + 20)) python3 /agents/atspi.py find "$1" "$2" 2> /dev/null; }
row_shown() { row_box "$1" 1 > /dev/null; }
card_idle() { row_shown Send; }
card_gone() { ! card_idle; }
shot() {
  sleep 1.2
  $H shot "$SHOTS/$1" > /dev/null || harness_fails "no shot $1"
  echo "shot: $1"
}

# rows <sql>: the rows of a query over OpenCode's database, opened read-only, their values separated by spaces.
rows() {
  python3 -I -c 'import sqlite3, sys
for row in sqlite3.connect("file:%s?mode=ro" % sys.argv[1], uri=True).execute(sys.argv[2]): print(*row)' "$DATABASE" "$1" 2> /dev/null
}
# press <name> <x> <y>: presses the one button whose name for a screen reader is this. The accessibility tree goes empty at
# times, after a press above all; the button is then clicked at x, y, where the shots place it, and the log says so.
press() {
  timeout 30 python3 /agents/atspi.py press "$1" 15 > /dev/null 2>&1 && return 0
  echo "the accessibility tree held no '$1', so the button was clicked"
  eval "$(xdotool getwindowgeometry --shell "$WINDOW")"
  xdotool mousemove $((X + $2)) $((Y + $3))
  sleep 0.3
  xdotool click 1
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
title_is() { probe_holds "d.terminals.some(t => t.address === \"$TERM_ID\" && t.title === \"$1\")"; }
# followed: the sessions the reader helper follows now, one a line.
followed() { pgrep -af 'reader-helper opencode-rows' | grep -oE 'ses_[0-9A-Za-z]+' | sort -u; }
follows_only() { [ "$(followed)" = "$1" ]; }
# say <text>: types a message in the chat's card and sends it.
say() {
  xdotool windowfocus "$WINDOW"
  xdotool type --delay 40 -- "$1"
  xdotool key Return
}

# Each section below is a check of the run's report, run in order; a section that waits on another is skipped when it fails.
export REPORT_SHOT_DIR=$SHOTS
report_shot() { "$H" shot "$1"; }
report_start opencode-chat

start_app() {
  serve opencode2 || harness_fails "the fake model server did not start"
  configure opencode2
  git init -q /work
  mkdir -p /tmp/bin
  ln -s /opt/opencode2/bin/opencode /tmp/bin/opencode
  Xvfb :99 -screen 0 1600x1000x24 > /tmp/xvfb.log 2>&1 &
  wait_for "the X display" 30 xdotool getdisplaygeometry || harness_fails "no X display"
  install_pane_probe "$HERDR_APP_HOME"
  printf '{ "frame.welcomed": "skipped" }\n' > "$HERDR_APP_HOME/shared.json"
  timeout 30 python3 /agents/atspi.py enable
  setsid nohup "$H" > /tmp/app.log 2>&1 &
  wait_for "the app window" 60 "$H" status || harness_fails "the app did not start"
  wait_for "a window with no dialog" 30 status_is 's.overlays.length === 0' || harness_fails "a dialog covers the window"
  WINDOW=$(xdotool search --onlyvisible --name Herdr | head -1)
  xdotool windowsize "$WINDOW" 1440 900
}
setup "the fake model server, the X display and the app start" start_app

install_chat() {

# The agents plugin is built from a copy of this checkout, which the container sees read-only.
COPY=/tmp/repo-copy
NODE_MODULES=/repo/node_modules
[ -d "$NODE_MODULES" ] || harness_fails "no node_modules at /repo for the plugin's build"
rm -rf "$COPY"; mkdir -p "$COPY"
tar -C /repo --exclude=./.git --exclude=./node_modules --exclude=./src/plugins/agents/helper/target \
  --exclude=./build/agents/helper-target -cf - . | tar -C "$COPY" -xf -
ln -s "$NODE_MODULES" "$COPY/node_modules"
sh "$COPY/bin/install" --without editor "$HERDR_APP_HOME" > /tmp/install-agents.log 2>&1 || { tail -20 /tmp/install-agents.log >&2; harness_fails "the agents plugin did not build or install"; }
app_do layout.switch '{"name":"Workspaces"}' > /dev/null
wait_for "the Workspaces layout with the chat" 30 status_is 's.layout === "Workspaces" && s.errors.length === 0' || { $H status >&2; harness_fails "the layout did not load"; }
  return 0
}
setup "the agents plugin builds and installs, and the Workspaces layout loads with the chat" install_chat
check_installed_mods "$HERDR_APP_HOME" "the agents plugin builds and installs, and the Workspaces layout loads with the chat"

start_opencode() {
  local answer
  space() { answer=$(app_do space.new '{"name":"opencode","folder":"/work","argv":["/tmp/bin/opencode"]}' 2>&1) && echo "$answer" | grep -q '"terminal"'; }
  wait_for "a space with OpenCode" 30 space || harness_fails "space.new answered: $answer"
  TAB=$(echo "$answer" | field tab)
  TERM_ID=$(echo "$answer" | field terminal)
  [ -n "$TAB" ] && [ -n "$TERM_ID" ] || harness_fails "space.new answered no tab and terminal: $answer"
  wait_for "OpenCode to take input in $TERM_ID" 60 screen_has "$TERM_ID" "Fake model" || { hc read "$TERM_ID" >&2; harness_fails "OpenCode did not take input"; }
  app_do tab.new '{"mod":"pane-probe"}' > /dev/null
  wait_for "the probe's first record" 30 grep -q '"what":"state"' "$PROBE_LOG" || harness_fails "the probe logged nothing"
  app_do tab.select "{\"id\":\"$TAB\"}" > /dev/null
  wait_for "the title of the start screen" 30 title_is OpenCode || harness_fails "the title is $(probe_now "JSON.stringify(d.terminals.map(t => t.title))")"
}
setup "OpenCode takes input in a terminal" start_opencode

check_button() {
  local pane
  pane=$(pane_of "$TERM_ID")
  [ -n "$pane" ] || harness_fails "no pane shows $TERM_ID"
  wait_for "the chat button of pane $pane" 30 probe_holds "JSON.stringify(d.paneButtons).includes('\"$pane\"') && JSON.stringify(d.paneButtons).includes('chat')" || { shot 00-no-button.png; check_fails "no chat button on OpenCode's pane: $(probe_now "JSON.stringify([d.paneButtons, d.terminals.map(t => t.program)])")"; }
  shot 01-terminal.png
  fact "the header of OpenCode's pane $pane offers the chat button"
}
unit "the pane header offers the chat on an OpenCode terminal" check_button

open_chat() {
  app_do chat.toggle > /dev/null
  wait_for "the chat in place of $TERM_ID" 30 chat_in_place_of "$TERM_ID" "$TAB" || { shot 02-no-chat.png; check_fails "the pane did not turn into the chat"; }
  wait_for "the chat's Send button" 60 card_idle || { shot 02-no-card.png; check_fails "the chat shows no input card for OpenCode"; }
  sleep 2
  shot 02-start-screen.png
  [ -z "$(followed)" ] || check_fails "the chat follows a session on the start screen: $(followed)"
  fact "the chat opens on OpenCode's start screen, with its card, and follows nothing"
}
unit "the chat opens on an OpenCode that has no conversation yet" --needs "the pane header offers the chat on an OpenCode terminal" open_chat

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
  press "$(choice_named "$third" "$PROMPT $AGAIN")" 700 435 || check_fails "the row of $third could not be pressed"
  wait_for "the chat to follow $third" 15 follows_only "$third" || { shot 07-not-followed.png; check_fails "the chat follows '$(followed)', not the $third chosen"; }
  wait_for "the card of the conversation chosen" 30 card_idle || check_fails "the conversation chosen shows no card"
  shot 07-chosen.png
  fact "the session pressed in the list is the one followed, $third"
  app_do chat.toggle > /dev/null
  wait_for "the terminal back in its pane" 30 terminal_back_in "$TERM_ID" "$TAB" || check_fails "the pane did not go back to OpenCode's terminal"
  app_do chat.toggle > /dev/null
  wait_for "the chat in place of $TERM_ID" 30 chat_in_place_of "$TERM_ID" "$TAB" || check_fails "the pane did not turn into the chat again"
  wait_for "the button to choose another" 30 row_shown "Choose another" || { shot 08-forgotten.png; check_fails "the chat opened again does not show the conversation chosen before"; }
  wait_for "the chat to follow $third again" 20 follows_only "$third" || check_fails "the chat opened again follows '$(followed)', not $third"
  fact "the choice stays when the pane goes to the terminal and back"
  press "Choose another" 1358 143 || check_fails "Choose another could not be pressed"
  wait_for "the list over the conversation" 60 row_shown Back || { shot 08-no-list.png; check_fails "Choose another opened no list"; }
  shot 08-choose-another.png
  press Back 804 617 || check_fails "Back could not be pressed"
  wait_for "the conversation behind the list" 60 card_idle || check_fails "Back did not show the conversation again"
  press "Choose another" 1358 143 || check_fails "Choose another could not be pressed again"
  wait_for "the row of $second" 60 row_shown "$(choice_named "$second" "$PROMPT")" || check_fails "the list has no row for $second"
  press "$(choice_named "$second" "$PROMPT")" 700 497 || check_fails "the row of $second could not be pressed"
  wait_for "the chat to follow $second" 20 follows_only "$second" || check_fails "the chat follows '$(followed)', not the $second chosen instead"
  shot 09-another-chosen.png
  fact "another session can be chosen in its place, and Back leaves the one followed"
}
unit "a person chooses the conversation OpenCode does not tell" --needs "two sessions of one title are not told apart" choose_session

back_to_terminal() {
  app_do chat.toggle > /dev/null
  wait_for "the terminal back in its pane" 30 terminal_back_in "$TERM_ID" "$TAB" || { shot 10-not-back.png; check_fails "the pane did not go back to OpenCode's terminal"; }
  screen_has "$TERM_ID" "Done: fake-tool-ok" || check_fails "OpenCode's screen does not show its last answer"
  shot 10-terminal-again.png
  fact "the toggle gives the pane back to OpenCode's terminal"
}
unit "the toggle gives the pane back to OpenCode's terminal" --needs "the chat opens on an OpenCode that has no conversation yet" back_to_terminal

echo "opencode-chat proof: done"
report_end
