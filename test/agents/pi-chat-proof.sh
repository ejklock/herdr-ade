#!/bin/bash
# Runs in the chat's Docker harness (run.sh pi-chat, pig-chat, omp-chat, prime-chat, kimi-chat): the chat on a terminal
# whose agent tells Herdr its conversation: Pi, one of Pi's format (PiG, oh-my-pi, Prime) or Kimi Code.
# usage: pi-chat-proof.sh <pi|pig|omp|prime|kimi>
# The machine is a second herdr-core reached through `hc machine add --via`, as in paste-proof.sh, but it runs as the user
# `tester`: a core that runs as root gives its programs no way to tell. The agent runs in a terminal on it, on the fake
# model server. The accessibility tree names no text of the conversation, so what the chat follows is read from the
# reader helper's own arguments on the machine, and the drawn conversation is in the shots.
# Each fact prints one `fact:` line and is a check of the run's report (/out/report.md); a fact that does not hold prints `FAIL:`
# and fails its section, which skips the sections that wait on it. The predictions, written before the first run:
#   1. The pane header offers the chat button on the agent's terminal.
#   2. Turned into the chat before the first message, the pane shows the input card, and no transcript is followed but
#      Prime's, which writes its file as it starts.
#   3. The first message, typed in the card, reaches the agent, which calls its tool and answers; the chat then follows the
#      file the agent writes to, and the usage shared for the terminal is the agent's own, with tokens.
#   4. After `/new` typed in the card, the next message starts another file, and the chat follows that one.
#   5. Stop in the card ends a turn that waits for a long command (Prime, whose Python does not start offline, has none).
#   6. Kimi Code asks before it runs its tool: a message typed in the card meanwhile is not sent, and the command stays
#      unanswered until it is allowed in the terminal. A line after an exclamation mark runs as a shell command, and once
#      the first session is chosen in Kimi's own list the chat follows it again.
#   7. The toggle gives the pane back to the agent's terminal, whose screen shows the last answer.
# Shots go to /out/<agent>-chat/shots, the log to /out/<agent>-chat/<agent>-chat-proof.log. The report ends with the count of passed,
# failed and skipped checks.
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
AGENT=${1:-}
OPTIONS=''
case $AGENT in
  pi) NAME=Pi SOURCE=pi PROGRAM=/opt/pi/bin/pi OPTIONS=' --offline --no-context-files' READY=fake-model ;;
  pig) NAME=PiG SOURCE=pig PROGRAM=/opt/pig/pig READY=128k ;;
  omp) NAME=oh-my-pi SOURCE=oh-my-pi PROGRAM=/opt/omp/omp READY='Fake model' ;;
  prime) NAME=Prime SOURCE=prime PROGRAM=/opt/prime/prime-agent READY=subagents ;;
  kimi) NAME='Kimi Code' SOURCE=kimi PROGRAM='env KIMI_DISABLE_TELEMETRY=1 KIMI_CODE_NO_AUTO_UPDATE=1 /opt/kimi/kimi' READY=fake-model ;;
  *) echo "usage: pi-chat-proof.sh <pi|pig|omp|prime|kimi>" >&2; exit 2 ;;
esac
SERVER=pi
case $AGENT in prime | kimi) SERVER=$AGENT ;; esac
OUT=/out/$AGENT-chat
SHOTS=$OUT/shots
MACHINE=other
MACHINE_USER=tester
MACHINE_HOME=/home/tester
MACHINE_RUNTIME=/tmp/xdg-b
CONFIG=$MACHINE_HOME/.$AGENT/agent
[ "$AGENT" != kimi ] || CONFIG=$MACHINE_HOME/.kimi-code
SESSIONS=$CONFIG/sessions
# shellcheck disable=SC2034 # read by probe-lib.sh
PROBE_LOG=/tmp/pane-probe.log
# shellcheck source=probe-lib.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/probe-lib.sh
rm -rf "$OUT"; mkdir -p "$SHOTS" "$XDG_RUNTIME_DIR" "$HERDR_APP_HOME" "$CONFIG" "$MACHINE_RUNTIME" /work
chmod 700 "$XDG_RUNTIME_DIR" "$MACHINE_RUNTIME"
exec > >(tee "$OUT/$AGENT-chat-proof.log") 2>&1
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
shot() {
  sleep 1.2
  $H shot "$SHOTS/$1" > /dev/null || harness_fails "no shot $1"
  echo "shot: $1"
}

# newest_session: the agent's session file written last on the machine.
newest_session() { find "$SESSIONS" -name '*.jsonl' -type f -printf '%T@ %p\n' 2> /dev/null | sort -rn | head -1 | cut -d' ' -f2-; }
session_count() { find "$SESSIONS" -name '*.jsonl' -type f 2> /dev/null | wc -l; }
sessions_are() { [ "$(session_count)" = "$1" ]; }
session_answered() { local file; file=$(newest_session); [ -n "$file" ] && grep -qF 'Done: fake-tool-ok' "$file"; }
# followed: the transcripts the reader helper follows on the machine now, one a line.
followed() { pgrep -u "$MACHINE_USER" -af 'reader-helper follow' | grep -oE "$SESSIONS/[^ ]+[.]jsonl" | sort -u; }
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
report_start "$AGENT-chat"

# configure_agent: the agent's provider in its documented place, with the questions of its first run answered.
configure_agent() {
  if [ "$AGENT" = kimi ]; then
    cp /agents/kimi/config.toml "$CONFIG/"
    return
  fi
  if [ "$AGENT" = omp ]; then
    cp /agents/pi/models.json "$CONFIG/models.yml"
    printf 'setupVersion: 3\nmodelRoles:\n  default: fake/fake-model\n' > "$CONFIG/config.yml"
    return
  fi
  cp /agents/pi/models.json /agents/pi/settings.json "$CONFIG/"
  [ "$AGENT" != prime ] || sed -i '0,/{/s//{ "agentTraces": { "enabled": false },/' "$CONFIG/settings.json"
}

start_app() {
  serve "$SERVER" || harness_fails "the fake model server did not start"
  configure_agent
  chown -R "$MACHINE_USER:$MACHINE_USER" "$MACHINE_HOME" "$MACHINE_RUNTIME" /work
  printf '#!/bin/bash\nprintf "\\033]7;file://localhost/work\\007"\ncd /work\nexec %s%s\n' "$PROGRAM" "$OPTIONS" > /tmp/agent-in-work
  chmod 755 /tmp/agent-in-work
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

add_machine() {
  local added
  added=$(hc machine add --json --name "$MACHINE" --session machine-b --via "setpriv --reuid $MACHINE_USER --regid $MACHINE_USER --init-groups env -u HC_SOCKET HOME=$MACHINE_HOME USER=$MACHINE_USER XDG_RUNTIME_DIR=$MACHINE_RUNTIME sh -c" 2>&1 | tr -d '\n')
  echo "hc machine add: $added"
  # shellcheck disable=SC2016 # the machine's shell expands $(id -un), not this one
  wait_for "the machine to answer as $MACHINE_USER" 60 bash -c "hc exec --on $MACHINE sh -c 'echo user=\$(id -un)' | grep -qF user=$MACHINE_USER" || harness_fails "the machine did not answer as $MACHINE_USER: $(hc machine ls --json 2>&1 | tr -d '\n' | cut -c1-400)"
}
setup "a second core answers as a user that is not root" add_machine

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

start_agent() {
  local arguments="{\"name\":\"$AGENT\",\"machine\":\"$MACHINE\",\"folder\":\"/work\",\"argv\":[\"/tmp/agent-in-work\"]}" answer
  space_on_machine() { answer=$(app_do space.new "$arguments" 2>&1) && echo "$answer" | grep -q '"terminal"'; }
  wait_for "a space on the machine" 60 space_on_machine || harness_fails "space.new on $MACHINE answered: $answer"
  TAB=$(echo "$answer" | field tab)
  TERM_ID=$(echo "$answer" | field terminal)
  [ -n "$TAB" ] && [ -n "$TERM_ID" ] || harness_fails "space.new answered no tab and terminal: $answer"
  if [ "$AGENT" = kimi ]; then
    wait_for "Kimi Code to ask whether it may trust /work" 60 screen_has "$TERM_ID" 'Trust and continue' || { hc read "$TERM_ID" >&2; harness_fails "Kimi Code did not ask whether it may trust /work"; }
    hc keys "$TERM_ID" enter > /dev/null
  fi
  wait_for "$NAME to take input in $TERM_ID" 60 screen_has "$TERM_ID" "$READY" || { hc read "$TERM_ID" >&2; harness_fails "$NAME did not take input on the machine"; }
  app_do tab.new '{"mod":"pane-probe"}' > /dev/null
  wait_for "the probe's first record" 30 grep -q '"what":"state"' "$PROBE_LOG" || harness_fails "the probe logged nothing"
  app_do tab.select "{\"id\":\"$TAB\"}" > /dev/null
}
setup "$NAME takes input in a terminal on the machine" start_agent

check_button() {
  local pane
  pane=$(pane_of "$TERM_ID")
  [ -n "$pane" ] || harness_fails "no pane shows $TERM_ID"
  wait_for "the chat button of pane $pane" 30 probe_holds "JSON.stringify(d.paneButtons).includes('\"$pane\"') && JSON.stringify(d.paneButtons).includes('chat')" || { shot 00-no-button.png; check_fails "no chat button on $NAME's pane: $(probe_now 'JSON.stringify(d.paneButtons)')"; }
  shot 01-terminal.png
  fact "the header of $NAME's pane $pane offers the chat button"
}
unit "the pane header offers the chat on a terminal of $NAME" check_button

open_chat() {
  app_do chat.toggle > /dev/null
  wait_for "the chat in place of $TERM_ID" 30 chat_in_place_of "$TERM_ID" "$TAB" || { shot 02-no-chat.png; check_fails "the pane did not turn into the chat"; }
  wait_for "the chat's Send button" 60 card_idle || { shot 02-no-card.png; check_fails "the chat shows no input card for $NAME"; }
  sleep 2
  shot 02-before-the-first-message.png
  if [ "$AGENT" = prime ]; then
    wait_for "the chat to follow the file Prime started with" 30 follows_only "$(newest_session)" || check_fails "the chat follows '$(followed)', not $(newest_session)"
    fact "the chat opens on a Prime with no message yet, with its card, and follows the file it started with"
    return
  fi
  [ -z "$(followed)" ] || check_fails "the chat follows a transcript before $NAME wrote one: $(followed)"
  fact "the chat opens on $NAME with no message yet, with its card, and follows nothing"
}
unit "the chat opens on $NAME that has no conversation yet" --needs "the pane header offers the chat on a terminal of $NAME" open_chat

# allow_tool: allows the command of Kimi Code in its terminal, which no other of these agents asks about.
state_is() { probe_holds "d.terminals.some(t => t.address === \"$TERM_ID\" && JSON.stringify(t.status ?? '').includes('$1'))"; }
allow_tool() {
  [ "$AGENT" = kimi ] || return 0
  wait_for "Kimi Code to ask" 30 state_is blocked || { hc read "$TERM_ID" >&2; check_fails "Kimi Code did not ask to run its command"; }
  sleep 1
  hc keys "$TERM_ID" enter > /dev/null
}

UNSENT="Not while it asks"
asks_first() {
  say "$PROMPT"
  wait_for "Kimi Code to ask" 60 state_is blocked || { hc read "$TERM_ID" >&2; check_fails "Kimi Code did not ask to run its command"; }
  sleep 2
  shot 03-asks.png
  say "$UNSENT"
  sleep 3
  shot 03-not-sent.png
  state_is blocked || { hc read "$TERM_ID" >&2; check_fails "a message typed while Kimi Code asks answered it"; }
  if screen_has "$TERM_ID" "$UNSENT"; then check_fails "a message typed while Kimi Code asks reached its terminal"; fi
  fact "a message typed while Kimi Code asks is not sent, and the command stays unanswered"
  xdotool key ctrl+a BackSpace
}

first_message() {
  local file
  if [ "$AGENT" = kimi ]; then asks_first; else say "$PROMPT"; fi
  allow_tool
  wait_for "$NAME's answer in its session file" 60 session_answered || { hc read "$TERM_ID" >&2; check_fails "$NAME did not answer the message typed in the card"; }
  file=$(newest_session)
  grep -qF "$PROMPT" "$file" || check_fails "$NAME's session file $file does not hold the typed message"
  fact "the message typed in the card reached $NAME, which ran its tool and answered"
  wait_for "the chat to follow $file" 30 follows_only "$file" || { shot 03-not-followed.png; check_fails "the chat follows '$(followed)', not $file"; }
  wait_for "the card to be idle" 30 card_idle || check_fails "the card did not go back to Send"
  shot 03-first-answer.png
  fact "the chat follows the file $NAME writes to, ${file##*/}"
}
unit "the first message goes to $NAME and its conversation is shown" --needs "the chat opens on $NAME that has no conversation yet" first_message

usage_shown() {
  wait_for "$NAME's usage" 45 probe_holds "Object.entries(d.usage ?? {}).some(([terminal, u]) => terminal === \"$TERM_ID\" && u.agent === '$SOURCE' && u.tokens !== null && u.tokens.input + u.tokens.output > 0)" || check_fails "the usage shared for $TERM_ID is not $NAME's: $(probe_now 'JSON.stringify(d.usage)')"
  fact "the usage of the terminal is what $NAME recorded: $(probe_now "JSON.stringify(d.usage[\"$TERM_ID\"].tokens)")"
}
unit "the usage of a terminal of $NAME is what $NAME recorded" --needs "the first message goes to $NAME and its conversation is shown" usage_shown

after_new() {
  local first file
  first=$(newest_session)
  say "/new"
  wait_for "$NAME's empty conversation" 30 bash -c "! hc read $TERM_ID | grep -qF 'Done: fake-tool-ok'" || check_fails "$NAME did not start a new conversation"
  shot 04-after-new.png
  wait_for "the card to be idle" 30 card_idle || check_fails "the card did not go back to Send after /new"
  say "$PROMPT"
  allow_tool
  wait_for "a second session file" 60 sessions_are 2 || { hc read "$TERM_ID" >&2; check_fails "$NAME wrote $(session_count) session files, not 2"; }
  wait_for "$NAME's second answer" 60 session_answered || check_fails "$NAME did not answer in its new conversation"
  file=$(newest_session)
  [ "$file" != "$first" ] || check_fails "the second message went to the first file"
  wait_for "the chat to follow $file" 45 follows_only "$file" || { shot 05-not-followed.png; check_fails "the chat follows '$(followed)', not $file"; }
  sleep 1
  shot 05-new-conversation.png
  fact "after /new the chat follows the new file, ${file##*/}"
}
unit "the chat follows $NAME to a new conversation" --needs "the first message goes to $NAME and its conversation is shown" after_new

HELD=$(node -p 'require("/agents/replies.json").held.prompt')
STOPPED='"stopReason":"aborted"'
[ "$AGENT" != kimi ] || STOPPED='"reason":"cancelled"'
stopped_in_file() { grep -qF "$STOPPED" "$(newest_session)"; }
stop_turn() {
  say "$HELD"
  allow_tool
  wait_for "the card's Stop" 30 row_shown Stop || { shot 05-no-stop.png; check_fails "the card shows no Stop while $NAME works"; }
  wait_for "the call of the long command" 30 grep -qF 'sleep 600' "$(newest_session)" || check_fails "$NAME did not call the long command"
  sleep 1
  shot 05-working.png
  timeout 60 python3 /agents/atspi.py press Stop 30 || check_fails "Stop could not be pressed"
  wait_for "the turn to end as stopped" 30 stopped_in_file || { hc read "$TERM_ID" >&2; check_fails "$NAME's file does not say the turn was stopped"; }
  wait_for "the card to be idle" 30 card_idle || { shot 05-not-stopped.png; check_fails "the card did not go back to Send after Stop"; }
  shot 05-stopped.png
  fact "Stop in the card ends $NAME's turn, and the card takes messages again"
}
[ "$AGENT" = prime ] || unit "Stop in the card ends a turn of $NAME" --needs "the chat follows $NAME to a new conversation" stop_turn

by_hand() {
  local file
  file=$(newest_session)
  say "!echo by-hand | tr a-z A-Z"
  wait_for "what the command printed in $file" 20 grep -qF 'BY-HAND' "$file" || { hc read "$TERM_ID" >&2; shot 05-not-run.png; check_fails "the line did not run as a shell command"; }
  wait_for "the card to be idle" 30 card_idle || check_fails "the card did not go back to Send"
  sleep 2
  shot 05-by-hand.png
  fact "a line after an exclamation mark runs as a shell command, and the session holds what it printed"
}
first_again() {
  local first
  first=$(find "$SESSIONS" -name '*.jsonl' -type f -printf '%T@ %p\n' | sort -n | head -1 | cut -d' ' -f2-)
  say "/sessions"
  wait_for "Kimi Code's list" 20 screen_has "$TERM_ID" "type to search" || { hc read "$TERM_ID" >&2; check_fails "Kimi Code shows no list of its sessions"; }
  hc keys "$TERM_ID" down enter > /dev/null
  wait_for "the chat to follow $first" 45 follows_only "$first" || { hc read "$TERM_ID" >&2; shot 05-not-followed-back.png; check_fails "the chat follows '$(followed)', not $first"; }
  sleep 2
  shot 05-first-again.png
  fact "once the first session is chosen in Kimi Code's list the chat follows it, before any message"
}
if [ "$AGENT" = kimi ]; then
  unit "a shell command typed in the card runs in Kimi Code" --needs "Stop in the card ends a turn of $NAME" by_hand
  unit "the chat follows Kimi Code back to its first session" --needs "a shell command typed in the card runs in Kimi Code" first_again
fi

back_to_terminal() {
  app_do chat.toggle > /dev/null
  wait_for "the terminal back in its pane" 30 terminal_back_in "$TERM_ID" "$TAB" || { shot 06-not-back.png; check_fails "the pane did not go back to $NAME's terminal"; }
  # Pi draws its screen again for the size of the pane, so the answer may be off it for a moment.
  wait_for "$NAME's last answer on its screen" 10 screen_has "$TERM_ID" "Done: fake-tool-ok" || check_fails "$NAME's screen does not show its last answer"
  shot 06-terminal-again.png
  fact "the toggle gives the pane back to $NAME's terminal"
}
unit "the toggle gives the pane back to $NAME's terminal" --needs "the chat opens on $NAME that has no conversation yet" back_to_terminal

echo "pi-chat proof: done"
report_end
