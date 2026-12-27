#!/bin/bash
# Runs in the chat's Docker harness (run.sh copilot-chat): the chat on a terminal that runs GitHub Copilot CLI 1.0.129 as npm
# installs it, a `node` that starts the program, on the fake model server. Copilot tells Herdr its session and what it is
# doing. Approvals are on, as Copilot starts by default; it runs commands that only read without asking, so its tool here
# writes a file too. The accessibility tree names no text of the conversation, so what the chat follows is read from the
# reader helper's own arguments, and the drawn conversation is in the shots.
# Each fact prints one `fact:` line and is a check of the run's report (/out/report.md); a fact that does not hold prints `FAIL:`
# and fails its section, which skips the sections that wait on it. The predictions, written before the first run:
#   1. The pane header offers the chat button on Copilot's terminal.
#   2. Turned into the chat before the first message, the pane shows the input card and follows nothing.
#   3. The first message, typed in the card, reaches Copilot, which asks to run its tool.
#   4. While it asks, a message typed in the card is not sent, and the command stays unanswered.
#   5. Allowed in the terminal, the command runs, Copilot answers and the chat follows the session's file.
#   6. The usage of the terminal is Copilot's: its tokens and its context window.
#   7. After `/new` typed in the card the chat is an empty one, and the next message goes to the new session, followed.
#   8. After `/resume <id>` typed in the card the chat follows the first session again, before any message.
#   9. The toggle gives the pane back to Copilot's terminal.
#  10. At a command that runs for ten minutes, the card's Stop ends Copilot's turn, which is written as stopped. The app's own
#      stop, one Esc, does not.
# Shots go to /out/copilot-chat/shots, the log to /out/copilot-chat/copilot-chat-proof.log. The report ends with the count of
# passed, failed and skipped checks; the exit is 1 when one failed or was skipped, 0 when all passed.
# shellcheck disable=SC2329 # each section below runs through unit and setup
set -uo pipefail
# shellcheck source=agent-env.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/agent-env.sh
# shellcheck source=report.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/report.sh
V=0.1.21
KEPT=$HOME/.copilot/session-state
# shellcheck disable=SC2034 # read by chat-lib.sh
MODE=copilot-chat SERVER=copilot
# Copilot reads its server from the environment only, and a terminal does not inherit the app's.
prepare_agent() {
  mkdir -p /tmp/bin
  cat > /tmp/bin/copilot << EOF
#!/bin/bash
export COPILOT_OFFLINE=true COPILOT_AUTO_UPDATE=false COPILOT_MODEL=gpt-5.4
export COPILOT_PROVIDER_BASE_URL=http://127.0.0.1:${PORT[copilot]}/v1 COPILOT_PROVIDER_API_KEY=fake-key-for-the-fake-model-server
exec /opt/copilot/node_modules/.bin/copilot "\$@"
EOF
  chmod 755 /tmp/bin/copilot
}
# shellcheck source=chat-lib.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/chat-lib.sh

# sessions: the files of the sessions with a message, the one begun last first, by the time their first line holds.
sessions() {
  node -e 'const fs = require("fs");
const begun = process.argv.slice(1).map((file) => [JSON.parse(fs.readFileSync(file, "utf8").split("\n")[0]).timestamp ?? "", file]);
for (const [, file] of begun.sort().reverse()) console.log(file)' "$KEPT"/*/events.jsonl 2> /dev/null
}
has_sessions() { [ "$(sessions | wc -l)" = "$1" ]; }
answers() { grep -cF 'Done: fake-tool-ok' "$1"; }
answered() { [ "$(answers "$1")" -ge "${2:-1}" ]; }
followed() { pgrep -af 'reader-helper follow' | grep -oE "$KEPT/[^ ]+[.]jsonl" | sort -u; }
state_is() { probe_holds "d.terminals.some(t => t.address === \"$TERM_ID\" && JSON.stringify(t.status ?? '').includes('$1'))"; }
states() { probe_now "JSON.stringify(d.terminals.map(t => [t.title, t.status]))"; }

start_copilot() { start_agent Copilot copilot '["/tmp/bin/copilot"]' "Interactive"; }
setup "Copilot takes input in a terminal" start_copilot
unit "the pane header offers the chat on a Copilot terminal" check_button Copilot
unit "the chat opens on a Copilot nobody wrote to yet" --needs "the pane header offers the chat on a Copilot terminal" open_chat Copilot

# asked_to_run <message>: types a message in the card that has Copilot ask for its tool.
asked_to_run() {
  say "$1"
  wait_for "Copilot to ask" 60 state_is blocked || { hc read "$TERM_ID" >&2; shot 03-not-asked.png; check_fails "Copilot did not ask to run its tool: $(states)"; }
}
# allow <sessions>: allows the command in the terminal; that many sessions then have a message, and the newest one is followed.
allow() {
  local file
  hc keys "$TERM_ID" enter > /dev/null
  wait_for "$1 sessions" 30 has_sessions "$1" || check_fails "Copilot has not $1 sessions: $(sessions)"
  file=$(sessions | head -1)
  wait_for "Copilot's answer in $file" 60 answered "$file" || { hc read "$TERM_ID" >&2; check_fails "Copilot did not answer in $file"; }
  wait_for "the chat to follow $file" 30 follows_only "$file" || { shot 05-not-followed.png; check_fails "the chat follows '$(followed)', not $file"; }
  wait_for "the card to be idle" 30 card_idle || check_fails "the card did not go back to Send"
}

UNSENT="Not while it asks"
first_message() {
  asked_to_run "$PROMPT"
  sleep 1
  shot 03-asks.png
  fact "the message typed in the card reached Copilot, which asks to run its tool"
  say "$UNSENT"
  sleep 3
  shot 04-not-sent.png
  state_is blocked || { hc read "$TERM_ID" >&2; check_fails "a message typed while Copilot asks answered it: $(states)"; }
  if screen_has "$TERM_ID" "$UNSENT"; then check_fails "a message typed while Copilot asks reached its terminal"; fi
  fact "a message typed while Copilot asks is not sent, and the command stays unanswered"
  xdotool key ctrl+a BackSpace
  allow 1
  FIRST=$(sessions | head -1)
  sleep 2
  shot 05-first-answer.png
  fact "allowed in the terminal, the command ran and the chat follows the answer in $FIRST"
}
unit "the first message goes to Copilot, and none while it asks for an approval" --needs "the chat opens on a Copilot nobody wrote to yet" first_message

usage_shown() {
  wait_for "Copilot's usage" 45 probe_holds "Object.entries(d.usage ?? {}).some(([terminal, u]) => terminal === \"$TERM_ID\" && u.agent === 'copilot' && u.tokens !== null && u.tokens.input + u.tokens.output > 0 && u.context !== null)" || { shot 05-no-usage.png; check_fails "no usage of Copilot: $(probe_now "JSON.stringify(d.usage)")"; }
  fact "the usage of the terminal is what Copilot recorded: $(probe_now "JSON.stringify([d.usage[\"$TERM_ID\"].tokens, d.usage[\"$TERM_ID\"].context])")"
}
unit "the usage of a Copilot terminal is what Copilot recorded" --needs "the first message goes to Copilot, and none while it asks for an approval" usage_shown

# The chat moves with the title, at once; the usage, whose follower counts here too, asks every 30 seconds.
after_new() {
  say "/new"
  wait_for "the chat to be empty and the usage to leave the session" 45 follows_only "" || { hc read "$TERM_ID" >&2; shot 06-still-followed.png; check_fails "after /new $(followed) is still followed"; }
  wait_for "the card of the empty chat" 20 card_idle || check_fails "the empty chat shows no card after /new"
  shot 06-after-new.png
  fact "after /new the chat is an empty one"
  asked_to_run "Second one. $PROMPT"
  allow 2
  sleep 2
  shot 07-second-session.png
  fact "the next message goes to the second session, $(sessions | head -1)"
}
unit "the chat follows Copilot to a new session" --needs "the first message goes to Copilot, and none while it asks for an approval" after_new

after_resume() {
  say "/resume $(basename "$(dirname "$FIRST")")"
  wait_for "the chat and the usage to follow $FIRST" 45 follows_only "$FIRST" || { hc read "$TERM_ID" >&2; shot 08-not-followed.png; check_fails "after /resume the chat follows '$(followed)', not $FIRST"; }
  sleep 2
  shot 08-resumed.png
  fact "after /resume the chat follows the session resumed, before any message"
}
unit "the chat follows Copilot back to a session resumed" --needs "the chat follows Copilot to a new session" after_resume

unit "the toggle gives the pane back to Copilot's terminal" --needs "the chat follows Copilot back to a session resumed" back_to_terminal Copilot
stopped() {
  stop_turn Copilot
  wait_for "the stop in $FIRST" 10 grep -q '"type":"abort"' "$FIRST" || check_fails "$FIRST holds no stop"
  fact "the stop is written in the session's file"
}
unit "Stop ends Copilot's turn" --needs "the toggle gives the pane back to Copilot's terminal" stopped

echo "copilot-chat proof: done"
report_end
