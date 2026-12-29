#!/bin/bash
# Sourced by the proofs of one agent's chat in a Herdr terminal (opencode-chat-proof.sh, codex-chat-proof.sh,
# gemini-chat-proof.sh, copilot-chat-proof.sh, grok-chat-proof.sh, antigravity-chat-proof.sh, goose-chat-proof.sh): the steps they share: the app's start, the chat's install, the agent's terminal, its chat button, the empty chat, the choice of a
# conversation from the list, the way back to the terminal and the stop of a turn. The proof
# sets MODE, the run's mode and the folder of its output, and SERVER, the fake server's name for the agent, and defines
# prepare_agent, which sets the agent's project and program up before the app starts, and followed, which prints what the
# reader helper follows now, one a line.
# shellcheck disable=SC2329,SC2034 # each step runs through unit, setup and wait_for, and the proof reads what they set
H=herdr-app-$V
export DISPLAY=:99 XDG_RUNTIME_DIR=/tmp/xdg HERDR_APP_HOME=/tmp/herdr-home
export HC_SOCKET=$XDG_RUNTIME_DIR/herdr-core/default.sock
OUT=/out/$MODE
SHOTS=$OUT/shots
# shellcheck disable=SC2034 # read by probe-lib.sh
PROBE_LOG=/tmp/pane-probe.log
# shellcheck source=probe-lib.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/probe-lib.sh
rm -rf "$OUT"; mkdir -p "$SHOTS" "$XDG_RUNTIME_DIR" "$HERDR_APP_HOME"
chmod 700 "$XDG_RUNTIME_DIR"
exec > >(tee "$OUT/$MODE-proof.log") 2>&1
finish() {
  cp /tmp/app.log "$OUT/app.log" 2> /dev/null
  cp "/tmp/server-$SERVER.log" "$OUT/server.log" 2> /dev/null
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
# shown_after_a_move <name>: whether the button of that name is shown, asked after the pointer moved over an empty part of the
# window: Herdr tells its accessibility tree again when it draws, and a still view may be left with the tree from before it.
POINTER_AT=0
shown_after_a_move() {
  POINTER_AT=$(( (POINTER_AT + 7) % 70 ))
  eval "$(xdotool getwindowgeometry --shell "$WINDOW")"
  xdotool mousemove $((X + 600 + POINTER_AT)) $((Y + 230))
  sleep 0.3
  row_shown "$1"
}
# on_screen <name>: the button of that name is shown. When the accessibility tree stays empty nothing can say so; the log
# then says it, and the step goes on by position, where a button that is not there fails the check after it.
on_screen() {
  local tree
  wait_for "the button '$1'" 20 shown_after_a_move "$1" && return 0
  tree=$(timeout 30 python3 /agents/atspi.py find "$1" 1 2>&1)
  echo "$tree"
  echo "$tree" | grep -qF "no node with a role of button or a name" || return 1
  echo "the accessibility tree is empty, so '$1' could not be looked for"
}
title_is() { probe_holds "d.terminals.some(t => t.address === \"$TERM_ID\" && t.title === \"$1\")"; }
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
report_start "$MODE"

# start_display: starts the X display :99, drawn by the processor; a proof that wants another defines its own before.
if ! declare -F start_display > /dev/null; then
  start_display() { Xvfb :99 -screen 0 1600x1000x24 > /tmp/xvfb.log 2>&1 & }
fi

start_app() {
  serve "$SERVER" || harness_fails "the fake model server did not start"
  configure "$SERVER"
  prepare_agent
  start_display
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

# start_agent <label> <name> <program and arguments, as a list in JSON> <text>: opens a space on /work with the agent in its
# terminal, sets TAB and TERM_ID, and waits until its screen shows the text it takes input with.
start_agent() {
  local label=$1 name=$2 argv=$3 ready=$4
  local answer
  space() { answer=$(app_do space.new "{\"name\":\"$name\",\"folder\":\"/work\",\"argv\":$argv}" 2>&1) && echo "$answer" | grep -q '"terminal"'; }
  wait_for "a space with $label" 30 space || harness_fails "space.new answered: $answer"
  TAB=$(echo "$answer" | field tab)
  TERM_ID=$(echo "$answer" | field terminal)
  [ -n "$TAB" ] && [ -n "$TERM_ID" ] || harness_fails "space.new answered no tab and terminal: $answer"
  wait_for "$label to take input in $TERM_ID" 60 screen_has "$TERM_ID" "$ready" || { hc read "$TERM_ID" >&2; harness_fails "$label did not take input"; }
  app_do tab.new '{"mod":"pane-probe"}' > /dev/null
  wait_for "the probe's first record" 30 grep -q '"what":"state"' "$PROBE_LOG" || harness_fails "the probe logged nothing"
  app_do tab.select "{\"id\":\"$TAB\"}" > /dev/null
}

# check_button <label>: the header of the agent's pane offers the chat button.
check_button() {
  local pane
  pane=$(pane_of "$TERM_ID")
  [ -n "$pane" ] || harness_fails "no pane shows $TERM_ID"
  wait_for "the chat button of pane $pane" 30 probe_holds "JSON.stringify(d.paneButtons).includes('\"$pane\"') && JSON.stringify(d.paneButtons).includes('chat')" || { shot 00-no-button.png; check_fails "no chat button on $1's pane: $(probe_now "JSON.stringify([d.paneButtons, d.terminals.map(t => t.program)])")"; }
  shot 01-terminal.png
  fact "the header of $1's pane $pane offers the chat button"
}

# open_chat <label> [<session>]: the pane turns into the chat of an agent nobody wrote to yet, which shows its card and
# follows nothing, or the session of an agent that keeps one from its start.
open_chat() {
  local session=${2:-}
  app_do chat.toggle > /dev/null
  wait_for "the chat in place of $TERM_ID" 30 chat_in_place_of "$TERM_ID" "$TAB" || { shot 02-no-chat.png; check_fails "the pane did not turn into the chat"; }
  wait_for "the chat's Send button" 60 card_idle || { shot 02-no-card.png; check_fails "the chat shows no input card for $1"; }
  sleep 2
  shot 02-start-screen.png
  wait_for "the chat to follow '$session'" 20 follows_only "$session" || check_fails "on the start screen the chat follows '$(followed)', not '$session'"
  fact "the chat opens on $1's start screen, with its card, and follows ${session:-nothing}"
}

# choose_conversations <label> <row> <session> <other row> <other session> [<rows>]: with the list on screen, each row, named as a
# screen reader reads it, is the session followed once it is pressed; the first stays chosen while the terminal is shown.
# The rows stand where the shots place the newest session and the one before it in a list of three; the list is centered, so
# one of another number of rows stands half a row higher or lower for each.
choose_conversations() {
  local label=$1 row=$2 session=$3 other_row=$4 other=$5 lower=$(((3 - ${6:-3}) * 31))
  press "$row" 700 $((435 + lower)) || check_fails "the row of $session could not be pressed"
  wait_for "the chat to follow $session" 15 follows_only "$session" || { shot 07-not-followed.png; check_fails "the chat follows '$(followed)', not the $session chosen"; }
  on_screen Send || check_fails "the conversation chosen shows no card"
  shot 07-chosen.png
  fact "the session pressed in the list is the one followed, $session"
  app_do chat.toggle > /dev/null
  wait_for "the terminal back in its pane" 30 terminal_back_in "$TERM_ID" "$TAB" || check_fails "the pane did not go back to $label's terminal"
  app_do chat.toggle > /dev/null
  wait_for "the chat in place of $TERM_ID" 30 chat_in_place_of "$TERM_ID" "$TAB" || check_fails "the pane did not turn into the chat again"
  on_screen "Choose another" || { shot 08-forgotten.png; check_fails "the chat opened again does not show the conversation chosen before"; }
  wait_for "the chat to follow $session again" 20 follows_only "$session" || check_fails "the chat opened again follows '$(followed)', not $session"
  fact "the choice stays when the pane goes to the terminal and back"
  press "Choose another" 1358 143 || check_fails "Choose another could not be pressed"
  on_screen Back || { shot 08-no-list.png; check_fails "Choose another opened no list"; }
  shot 08-choose-another.png
  press Back 804 $((617 - lower)) || check_fails "Back could not be pressed"
  on_screen Send || check_fails "Back did not show the conversation again"
  press "Choose another" 1358 143 || check_fails "Choose another could not be pressed again"
  # Herdr's tree may be left without the row, which the shot shows: which session is followed after the press decides.
  wait_for "the row of $other" 20 shown_after_a_move "$other_row" || shot 08-row-not-told.png
  press "$other_row" 700 $((497 + lower)) || check_fails "the row of $other could not be pressed"
  wait_for "the chat to follow $other" 20 follows_only "$other" || check_fails "the chat follows '$(followed)', not the $other chosen instead"
  shot 09-another-chosen.png
  fact "another session can be chosen in its place, and Back leaves the one followed"
}

# back_to_terminal <label>: the toggle gives the pane back to the agent's terminal, whose screen shows its last answer.
back_to_terminal() {
  app_do chat.toggle > /dev/null
  wait_for "the terminal back in its pane" 30 terminal_back_in "$TERM_ID" "$TAB" || { shot 10-not-back.png; check_fails "the pane did not go back to $1's terminal"; }
  # An agent draws its screen again for the size of the pane, so the answer may be off it for a moment.
  wait_for "$1's last answer on its screen" 10 screen_has "$TERM_ID" "Done: fake-tool-ok" || check_fails "$1's screen does not show its last answer"
  shot 10-terminal-again.png
  fact "the toggle gives the pane back to $1's terminal"
}

# stop_turn <label> [<asks> [<argument>...]]: in the chat again, the agent works on a command that runs for ten minutes, and the card's
# Stop ends the turn. An agent that asks before it runs one is allowed it in its terminal, once the command <asks> succeeds.
HELD=$(node -p 'require("/agents/replies.json").held.prompt')
held_runs() { pgrep -xf 'sleep 600'; }
stop_turn() {
  local label=$1
  shift
  app_do chat.toggle > /dev/null
  wait_for "the chat in place of $TERM_ID" 30 chat_in_place_of "$TERM_ID" "$TAB" || check_fails "the pane did not turn into the chat again"
  wait_for "the chat's Send button" 60 card_idle || { shot 11-no-card.png; check_fails "the chat shows no input card"; }
  say "$HELD"
  if [ $# -gt 0 ]; then
    wait_for "$label to ask" 30 "$@" || { hc read "$TERM_ID" >&2; check_fails "$label did not ask to run the long command"; }
    hc keys "$TERM_ID" enter > /dev/null
  fi
  wait_for "the long command to run" 30 held_runs || { hc read "$TERM_ID" >&2; check_fails "$label does not run the long command"; }
  on_screen Stop || { shot 11-no-stop.png; check_fails "the card shows no Stop while $label works"; }
  shot 11-working.png
  timeout 60 python3 /agents/atspi.py press Stop 30 || check_fails "Stop could not be pressed"
  wait_for "the card to be idle" 30 card_idle || { hc read "$TERM_ID" >&2; shot 11-not-stopped.png; check_fails "$label still works after Stop"; }
  shot 12-stopped.png
  fact "Stop in the card ends $label's turn, and the card takes messages again"
}
