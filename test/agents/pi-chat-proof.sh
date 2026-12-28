#!/bin/bash
# Runs in the chat's Docker harness (run.sh pi-chat, pig-chat, omp-chat, prime-chat, kimi-chat, crush-chat, hermes-chat, command-code-chat): the chat on a terminal
# whose agent tells Herdr its conversation: Pi, one of Pi's format (PiG, oh-my-pi, Prime), Kimi Code, Crush or Hermes; or
# keeps a record of it for its own use: Command Code.
# usage: pi-chat-proof.sh <pi|pig|omp|prime|kimi|crush|hermes|command-code>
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
#      file the agent writes to, and the usage shared for the terminal is the agent's own, with tokens, or the cost for Crush.
#   4. After `/new` typed in the card, the next message starts another file, and the chat follows that one. Crush keeps its
#      sessions in one database and takes ctrl+n in its terminal: the chat then empties before the next message. Hermes
#      asks in its terminal whether the conversation may be left, and keeps its sessions in one database too.
#   5. Stop in the card ends a turn that waits for a long command (Prime, whose Python does not start offline, has none).
#   6. Kimi Code and Crush ask before they run the tool: a message typed in the card meanwhile is not sent, and the command stays
#      unanswered until it is allowed in the terminal. A line after an exclamation mark runs as a shell command, and once
#      the first session is chosen in the agent's own list the chat follows it again.
#   7. `/resume` in Hermes and Command Code, typed in the card, brings the first conversation back, the latter by a list in its
#      terminal, and the chat follows it. Command Code writes no step before it is over, so the message whose command runs on
#      is in no file, and stays shown in the chat past 30 s (seen in the shot).
#   8. The toggle gives the pane back to the agent's terminal, whose screen shows the last answer.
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
  crush) NAME=Crush SOURCE=crush PROGRAM=/opt/crush/crush READY=Ready ;;
  hermes) NAME=Hermes SOURCE=hermes PROGRAM=/opt/hermes/.venv/bin/hermes READY=fake-model ;;
  command-code)
    NAME='Command Code' SOURCE=command-code READY=fake-model OPTIONS=' --local-only --trust --yolo -m fake/fake-model'
    PROGRAM='env COMMANDCODE_SKIP_UPDATES=1 /opt/command-code/node_modules/.bin/command-code'
    ;;
  *) echo "usage: pi-chat-proof.sh <pi|pig|omp|prime|kimi|crush|hermes|command-code>" >&2; exit 2 ;;
esac
SERVER=pi
case $AGENT in prime | kimi | crush | hermes | command-code) SERVER=$AGENT ;; esac
OUT=/out/$AGENT-chat
SHOTS=$OUT/shots
MACHINE=other
MACHINE_USER=tester
MACHINE_HOME=/home/tester
MACHINE_RUNTIME=/tmp/xdg-b
CONFIG=$MACHINE_HOME/.$AGENT/agent
[ "$AGENT" != kimi ] || CONFIG=$MACHINE_HOME/.kimi-code
[ "$AGENT" != crush ] || CONFIG=$MACHINE_HOME/.config/crush
[ "$AGENT" != hermes ] || CONFIG=$MACHINE_HOME/.hermes
[ "$AGENT" != command-code ] || CONFIG=$MACHINE_HOME/.commandcode
SESSIONS=$CONFIG/sessions
[ "$AGENT" != command-code ] || SESSIONS=$CONFIG/projects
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

# session_files: each session file on the machine after the time it was written, without what Command Code keeps beside its own.
session_files() { find "$SESSIONS" -name '*.jsonl' ! -name '*.checkpoints.jsonl' -type f -printf '%T@ %p\n' 2> /dev/null; }
# newest_session: the agent's session file written last on the machine.
newest_session() { session_files | sort -rn | head -1 | cut -d' ' -f2-; }
session_count() { session_files | wc -l; }
sessions_are() { [ "$(session_count)" = "$1" ]; }
oldest_session() { session_files | sort -n | head -1 | cut -d' ' -f2-; }
# session_holds <session> <text>: whether what the agent wrote of the session holds the text.
session_holds() { [ -n "$1" ] && grep -qF -- "$2" "$1"; }
session_answered() { session_holds "$(newest_session)" 'Done: fake-tool-ok'; }
# followed: the transcripts the reader helper follows on the machine now, one a line.
followed() { pgrep -u "$MACHINE_USER" -af 'reader-helper follow' | grep -oE "$SESSIONS/[^ ]+[.]jsonl" | sort -u; }
if [ "$AGENT" = crush ]; then
  # Crush keeps the sessions of a project in one database, so a session is told by its id.
  rows() {
    python3 -I -c 'import sqlite3, sys
for row in sqlite3.connect("file:/work/.crush/crush.db?mode=ro", uri=True).execute(sys.argv[1], sys.argv[2:]): print(*row)' "$@" 2> /dev/null
  }
  newest_session() { rows "select session_id from messages order by rowid desc limit 1"; }
  oldest_session() { rows "select session_id from messages order by rowid limit 1"; }
  session_count() { rows "select count(distinct session_id) from messages"; }
  session_holds() { [ "$(rows "select count(*) from messages where session_id = ? and instr(parts, ?) > 0" "$1" "$2")" -gt 0 ]; }
  followed() { pgrep -u "$MACHINE_USER" -af 'reader-helper crush-rows' | grep -oE 'crush[.]db [0-9a-f-]+' | cut -d' ' -f2 | sort -u; }
fi
if [ "$AGENT" = hermes ]; then
  # Hermes keeps every session in one database, those of its sub-agents among them.
  rows() {
    python3 -I -c 'import sqlite3, sys
for row in sqlite3.connect("file:" + sys.argv[1] + "?mode=ro", uri=True).execute(sys.argv[2], sys.argv[3:]): print(*row)' "$CONFIG/state.db" "$@" 2> /dev/null
  }
  newest_session() { rows "select session_id from messages order by id desc limit 1"; }
  oldest_session() { rows "select session_id from messages order by id limit 1"; }
  session_count() { rows "select count(distinct session_id) from messages"; }
  session_holds() {
    [ "$(rows "select count(*) from messages where session_id = ? and instr(coalesce(content, '') || coalesce(tool_calls, '') || coalesce(finish_reason, ''), ?) > 0" "$1" "$2")" -gt 0 ]
  }
  followed() { pgrep -u "$MACHINE_USER" -af 'reader-helper hermes-rows' | grep -oE 'state[.]db [A-Za-z0-9_-]+' | cut -d' ' -f2 | sort -u; }
fi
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
  if [ "$AGENT" = crush ]; then
    # The file says that the question of a project's first start, whether to write notes on it, was answered.
    mkdir -p /work/.crush
    touch /work/.crush/init
    cp /agents/crush/crush.json "$CONFIG/"
    return
  fi
  if [ "$AGENT" = hermes ]; then
    cp /agents/hermes/config.yaml "$CONFIG/"
    return
  fi
  if [ "$AGENT" = command-code ]; then
    cp /agents/command-code/config.json /agents/command-code/providers.json "$CONFIG/"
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
  wait_for "$NAME to take input in $TERM_ID" 120 screen_has "$TERM_ID" "$READY" || { hc read "$TERM_ID" >&2; harness_fails "$NAME did not take input on the machine"; }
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
  # Hermes tells its session as it starts, so the chat may follow one that holds nothing yet.
  [ -z "$(followed)" ] || { [ "$AGENT" = hermes ] && sessions_are 0; } || check_fails "the chat follows a transcript before $NAME wrote one: $(followed)"
  fact "the chat opens on $NAME with no message yet, with its card, and follows nothing"
}
unit "the chat opens on $NAME that has no conversation yet" --needs "the pane header offers the chat on a terminal of $NAME" open_chat

# asks: whether the agent asks before it runs a command: Kimi Code and Crush do. allow_tool: allows it in the terminal.
asks() { [ "$AGENT" = kimi ] || [ "$AGENT" = crush ]; }
state_is() { probe_holds "d.terminals.some(t => t.address === \"$TERM_ID\" && JSON.stringify(t.status ?? '').includes('$1'))"; }
allow_tool() {
  asks || return 0
  wait_for "$NAME to ask" 30 state_is blocked || { hc read "$TERM_ID" >&2; check_fails "$NAME did not ask to run its command"; }
  sleep 1
  hc keys "$TERM_ID" enter > /dev/null
}

UNSENT="Not while it asks"
asks_first() {
  say "$PROMPT"
  wait_for "$NAME to ask" 60 state_is blocked || { hc read "$TERM_ID" >&2; check_fails "$NAME did not ask to run its command"; }
  sleep 2
  shot 03-asks.png
  say "$UNSENT"
  sleep 3
  shot 03-not-sent.png
  state_is blocked || { hc read "$TERM_ID" >&2; check_fails "a message typed while $NAME asks answered it"; }
  if screen_has "$TERM_ID" "$UNSENT"; then check_fails "a message typed while $NAME asks reached its terminal"; fi
  fact "a message typed while $NAME asks is not sent, and the command stays unanswered"
  xdotool key ctrl+a BackSpace
}

first_message() {
  local file
  if asks; then asks_first; else say "$PROMPT"; fi
  allow_tool
  wait_for "$NAME's answer in its session file" 60 session_answered || { hc read "$TERM_ID" >&2; check_fails "$NAME did not answer the message typed in the card"; }
  file=$(newest_session)
  session_holds "$file" "$PROMPT" || check_fails "$NAME's session file $file does not hold the typed message"
  fact "the message typed in the card reached $NAME, which ran its tool and answered"
  wait_for "the chat to follow $file" 30 follows_only "$file" || { shot 03-not-followed.png; check_fails "the chat follows '$(followed)', not $file"; }
  wait_for "the card to be idle" 30 card_idle || check_fails "the card did not go back to Send"
  shot 03-first-answer.png
  fact "the chat follows the file $NAME writes to, ${file##*/}"
}
unit "the first message goes to $NAME and its conversation is shown" --needs "the chat opens on $NAME that has no conversation yet" first_message

SPENT='u.tokens !== null && u.tokens.input + u.tokens.output > 0'
[ "$AGENT" != crush ] || SPENT="u.costUsd > 0 && u.model === 'fake-model'"
usage_shown() {
  wait_for "$NAME's usage" 45 probe_holds "Object.entries(d.usage ?? {}).some(([terminal, u]) => terminal === \"$TERM_ID\" && u.agent === '$SOURCE' && $SPENT)" || check_fails "the usage shared for $TERM_ID is not $NAME's: $(probe_now 'JSON.stringify(d.usage)')"
  fact "the usage of the terminal is what $NAME recorded: $(probe_now "JSON.stringify([d.usage[\"$TERM_ID\"].tokens, d.usage[\"$TERM_ID\"].costUsd])")"
}
unit "the usage of a terminal of $NAME is what $NAME recorded" --needs "the first message goes to $NAME and its conversation is shown" usage_shown

after_new() {
  local first file
  first=$(newest_session)
  if [ "$AGENT" = crush ]; then hc keys "$TERM_ID" ctrl+n > /dev/null; else say "/new"; fi
  if [ "$AGENT" = hermes ]; then
    wait_for "Hermes to ask whether to leave the conversation" 30 state_is blocked || { hc read "$TERM_ID" >&2; shot 04-not-asked.png; check_fails "Hermes did not ask about /new"; }
    shot 04-asks.png
    hc keys "$TERM_ID" enter > /dev/null
    left() { screen_has "$TERM_ID" 'New session started'; }
  else
    left() { ! screen_has "$TERM_ID" 'Done: fake-tool-ok'; }
  fi
  wait_for "$NAME's empty conversation" 30 left || check_fails "$NAME did not start a new conversation"
  if [ "$AGENT" = crush ]; then
    wait_for "the chat to follow nothing" 50 follows_only "" || { shot 04-still-followed.png; check_fails "after ctrl+n the chat follows '$(followed)'"; }
  fi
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
[ "$AGENT" != crush ] || STOPPED='"reason":"canceled"'
[ "$AGENT" != hermes ] || STOPPED=interrupted
[ "$AGENT" != command-code ] || STOPPED='Command aborted'
held_runs() {
  if [ "$AGENT" = command-code ]; then screen_has "$TERM_ID" 'sleep 600'; else session_holds "$(newest_session)" 'sleep 600'; fi
}
stopped_in_file() { session_holds "$(newest_session)" "$STOPPED"; }
stop_turn() {
  say "$HELD"
  allow_tool
  wait_for "the card's Stop" 30 row_shown Stop || { shot 05-no-stop.png; check_fails "the card shows no Stop while $NAME works"; }
  wait_for "the call of the long command" 30 held_runs || check_fails "$NAME did not call the long command"
  sleep 1
  shot 05-working.png
  if [ "$AGENT" = command-code ]; then
    sleep 32
    shot 05-still-shown.png
    if session_holds "$(newest_session)" "$HELD"; then check_fails "Command Code wrote the message before its command was over, so the shot does not show one it has yet to write"; fi
    fact "Command Code has written nothing of a message sent over 30 s ago, whose command still runs"
  fi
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
  wait_for "what the command printed in $file" 20 session_holds "$file" 'BY-HAND' || { hc read "$TERM_ID" >&2; shot 05-not-run.png; check_fails "the line did not run as a shell command"; }
  wait_for "the card to be idle" 30 card_idle || check_fails "the card did not go back to Send"
  sleep 2
  shot 05-by-hand.png
  fact "a line after an exclamation mark runs as a shell command, and the session holds what it printed"
}
LIST='type to search'
[ "$AGENT" != crush ] || LIST='Enter session name'
first_again() {
  local first
  first=$(oldest_session)
  if [ "$AGENT" = crush ]; then hc keys "$TERM_ID" ctrl+s > /dev/null; else say "/sessions"; fi
  wait_for "$NAME's list" 20 screen_has "$TERM_ID" "$LIST" || { hc read "$TERM_ID" >&2; check_fails "$NAME shows no list of its sessions"; }
  hc keys "$TERM_ID" down enter > /dev/null
  wait_for "the chat to follow $first" 45 follows_only "$first" || { hc read "$TERM_ID" >&2; shot 05-not-followed-back.png; check_fails "the chat follows '$(followed)', not $first"; }
  sleep 2
  shot 05-first-again.png
  fact "once the first session is chosen in $NAME's list the chat follows it, before any message"
}
if asks; then
  unit "a shell command typed in the card runs in $NAME" --needs "Stop in the card ends a turn of $NAME" by_hand
  unit "the chat follows $NAME back to its first session" --needs "a shell command typed in the card runs in $NAME" first_again
fi

resumed() {
  local first
  first=$(oldest_session)
  if [ "$AGENT" = command-code ]; then
    say "/resume"
    wait_for "Command Code's list" 20 screen_has "$TERM_ID" 'Resume Session' || { hc read "$TERM_ID" >&2; check_fails "Command Code shows no list of its sessions"; }
    sleep 1
    hc keys "$TERM_ID" down enter > /dev/null
  else
    say "/resume 1"
  fi
  wait_for "the chat to follow $first" 45 follows_only "$first" || { hc read "$TERM_ID" >&2; shot 05-not-followed-back.png; check_fails "the chat follows '$(followed)', not $first"; }
  sleep 2
  shot 05-first-again.png
  fact "/resume in the card brings the first conversation back, and the chat follows it"
}
case $AGENT in
  hermes | command-code) unit "the chat follows $NAME back to its first session" --needs "Stop in the card ends a turn of $NAME" resumed ;;
esac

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
