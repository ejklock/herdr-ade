#!/bin/bash
# Runs in the chat's Docker harness (run.sh grok-chat): the chat on a terminal that runs Grok 1.0.116 as npm installs it, on
# the fake model server. Grok tells Herdr what it is doing, and its session to nobody: the reader helper finds it in what Grok
# writes for itself. Its tool here pipes to `tee`, which Grok asks about, as it does not of a plain `echo`. The accessibility
# tree names no text of the conversation, so what the chat follows is read from the reader helper's own arguments, and the
# drawn conversation is in the shots.
# Each fact prints one `fact:` line and is a check of the run's report (/out/report.md); a fact that does not hold prints `FAIL:`
# and fails its section, which skips the sections that wait on it. The predictions, written before the first run:
#   1. The pane header offers the chat button on Grok's terminal.
#   2. Turned into the chat before the first message, the pane shows the input card and follows nothing.
#   3. The first message, typed in the card, reaches Grok, which asks to run its tool.
#   4. While it asks, a message typed in the card is not sent, and the command stays unanswered.
#   5. Allowed in the terminal, the command runs, Grok answers and the chat follows the session's file.
#   6. The usage of the terminal is Grok's: its tokens, and its context with the size the config gives the model.
#   7. After `/new` typed in the card the chat is an empty one, and the next message goes to the new session, followed.
#   8. After `/resume <id>` typed in the card the chat follows the first session again, before any message.
#   9. A line after an exclamation mark runs as a shell command, and is not sent to the model.
#  10. The toggle gives the pane back to Grok's terminal.
#  11. At a command that runs for ten minutes, the card's Stop ends Grok's turn, which is written as stopped. The app's own
#      stop, one Esc, does not.
# Shots go to /out/grok-chat/shots, the log to /out/grok-chat/grok-chat-proof.log. The report ends with the count of
# passed, failed and skipped checks; the exit is 1 when one failed or was skipped, 0 when all passed.
# shellcheck disable=SC2329 # each section below runs through unit and setup
set -uo pipefail
# shellcheck source=agent-env.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/agent-env.sh
# shellcheck source=report.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/report.sh
V=0.1.21
KEPT=$HOME/.grok/sessions
# shellcheck disable=SC2034 # read by chat-lib.sh
MODE=grok-chat SERVER=grok
prepare_agent() {
  mkdir -p /tmp/bin
  ln -s /opt/grok/node_modules/.bin/grok /tmp/bin/grok
}
# shellcheck source=chat-lib.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/chat-lib.sh

# sessions: the files of the sessions with a message, the one begun last first, by the time their first line holds.
sessions() {
  node -e 'const fs = require("fs");
const begun = process.argv.slice(1).map((file) => [JSON.parse(fs.readFileSync(file, "utf8").split("\n")[0]).timestamp_us, file]);
for (const [, file] of begun.sort(([a], [b]) => b - a)) console.log(file)' "$KEPT"/*/*/updates.jsonl 2> /dev/null
}
has_sessions() { [ "$(sessions | wc -l)" = "$1" ]; }
answers() { grep -cF 'Done: fake-tool-ok' "$1"; }
answered() { [ "$(answers "$1")" -ge "${2:-1}" ]; }
followed() { pgrep -af 'reader-helper follow' | grep -oE "$KEPT/[^ ]+[.]jsonl" | sort -u; }
state_is() { probe_holds "d.terminals.some(t => t.address === \"$TERM_ID\" && JSON.stringify(t.status ?? '').includes('$1'))"; }
states() { probe_now "JSON.stringify(d.terminals.map(t => [t.title, t.status]))"; }

start_grok() { start_agent Grok grok '["/tmp/bin/grok"]' "auto-review"; }
setup "Grok takes input in a terminal" start_grok
unit "the pane header offers the chat on a Grok terminal" check_button Grok
unit "the chat opens on a Grok nobody wrote to yet" --needs "the pane header offers the chat on a Grok terminal" open_chat Grok

# asked_to_run <message>: types a message in the card that has Grok ask for its tool.
asked_to_run() {
  say "$1"
  wait_for "Grok to ask" 60 state_is blocked || { hc read "$TERM_ID" >&2; shot 03-not-asked.png; check_fails "Grok did not ask to run its tool: $(states)"; }
}
# allow <sessions>: allows the command in the terminal; that many sessions then have a message, and the newest one is followed.
allow() {
  local file
  hc keys "$TERM_ID" enter > /dev/null
  wait_for "$1 sessions" 30 has_sessions "$1" || check_fails "Grok has not $1 sessions: $(sessions)"
  file=$(sessions | head -1)
  wait_for "Grok's answer in $file" 60 answered "$file" || { hc read "$TERM_ID" >&2; check_fails "Grok did not answer in $file"; }
  wait_for "the chat to follow $file" 30 follows_only "$file" || { shot 05-not-followed.png; check_fails "the chat follows '$(followed)', not $file"; }
  wait_for "the card to be idle" 30 card_idle || check_fails "the card did not go back to Send"
}

UNSENT="Not while it asks"
first_message() {
  asked_to_run "$PROMPT"
  sleep 1
  shot 03-asks.png
  fact "the message typed in the card reached Grok, which asks to run its tool"
  say "$UNSENT"
  sleep 3
  shot 04-not-sent.png
  state_is blocked || { hc read "$TERM_ID" >&2; check_fails "a message typed while Grok asks answered it: $(states)"; }
  if screen_has "$TERM_ID" "$UNSENT"; then check_fails "a message typed while Grok asks reached its terminal"; fi
  fact "a message typed while Grok asks is not sent, and the command stays unanswered"
  xdotool key ctrl+a BackSpace
  allow 1
  FIRST=$(sessions | head -1)
  sleep 2
  shot 05-first-answer.png
  fact "allowed in the terminal, the command ran and the chat follows the answer in $FIRST"
}
unit "the first message goes to Grok, and none while it asks for an approval" --needs "the chat opens on a Grok nobody wrote to yet" first_message

usage_shown() {
  wait_for "Grok's usage" 45 probe_holds "Object.entries(d.usage ?? {}).some(([terminal, u]) => terminal === \"$TERM_ID\" && u.agent === 'grok' && u.context?.size === 128000 && u.tokens !== null && u.tokens.input + u.tokens.output > 0 && u.context !== null)" || { shot 05-no-usage.png; check_fails "no usage of Grok: $(probe_now "JSON.stringify(d.usage)")"; }
  fact "the usage of the terminal is what Grok recorded: $(probe_now "JSON.stringify([d.usage[\"$TERM_ID\"].tokens, d.usage[\"$TERM_ID\"].context])")"
}
unit "the usage of a Grok terminal is what Grok recorded" --needs "the first message goes to Grok, and none while it asks for an approval" usage_shown

# The chat moves with the title, or 2 seconds after it when Grok had not told the new session yet; the usage, whose follower
# counts here too, asks every 30 seconds, and once more when it asked in that moment.
after_new() {
  say "/new"
  wait_for "the chat to be empty and the usage to leave the session" 65 follows_only "" || { hc read "$TERM_ID" >&2; shot 06-still-followed.png; check_fails "after /new $(followed) is still followed"; }
  wait_for "the card of the empty chat" 20 card_idle || check_fails "the empty chat shows no card after /new"
  shot 06-after-new.png
  fact "after /new the chat is an empty one"
  asked_to_run "Second one. $PROMPT"
  allow 2
  sleep 2
  shot 07-second-session.png
  fact "the next message goes to the second session, $(sessions | head -1)"
}
unit "the chat follows Grok to a new session" --needs "the first message goes to Grok, and none while it asks for an approval" after_new

after_resume() {
  say "/resume $(basename "$(dirname "$FIRST")")"
  wait_for "the chat and the usage to follow $FIRST" 45 follows_only "$FIRST" || { hc read "$TERM_ID" >&2; shot 08-not-followed.png; check_fails "after /resume the chat follows '$(followed)', not $FIRST"; }
  sleep 2
  shot 08-resumed.png
  fact "after /resume the chat follows the session resumed, before any message"
}
unit "the chat follows Grok back to a session resumed" --needs "the chat follows Grok to a new session" after_resume

by_hand() {
  say "!echo by-hand | tr a-z A-Z"
  wait_for "the command in $FIRST" 20 grep -qF '"bash_command":"echo by-hand | tr a-z A-Z"' "$FIRST" || { hc read "$TERM_ID" >&2; shot 09-not-run.png; check_fails "the line did not run as a shell command"; }
  wait_for "what it printed" 10 grep -qF '"output_for_prompt":"BY-HAND"' "$FIRST" || check_fails "$FIRST does not hold what the command printed"
  wait_for "the card to be idle" 30 card_idle || check_fails "the card did not go back to Send"
  sleep 2
  shot 09-by-hand.png
  fact "a line after an exclamation mark runs as a shell command, and the session holds what it printed"
}
unit "a shell command typed in the card runs in Grok" --needs "the chat follows Grok back to a session resumed" by_hand

unit "the toggle gives the pane back to Grok's terminal" --needs "a shell command typed in the card runs in Grok" back_to_terminal Grok
stopped() {
  stop_turn Grok
  wait_for "the stop in $FIRST" 10 grep -q '"stop_reason":"cancelled"' "$FIRST" || check_fails "$FIRST holds no stop"
  fact "the stop is written in the session's file"
}
unit "Stop ends Grok's turn" --needs "the toggle gives the pane back to Grok's terminal" stopped

echo "grok-chat proof: done"
report_end
