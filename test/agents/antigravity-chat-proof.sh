#!/bin/bash
# Runs in the chat's Docker harness (run.sh antigravity-chat): the chat on a terminal that runs Antigravity CLI 1.6.4 as its
# release holds it, on the fake model server. Antigravity tells Herdr what it is doing, and its conversation to nobody: the
# reader helper finds it by the lock the process holds open. The accessibility tree names no text of the conversation, so what
# the chat follows is read from the reader helper's own arguments, and the drawn conversation is in the shots.
# Each fact prints one `fact:` line and is a check of the run's report (/out/report.md); a fact that does not hold prints `FAIL:`
# and fails its section, which skips the sections that wait on it. The predictions, written before the first run:
#   1. The pane header offers the chat button on Antigravity's terminal.
#   2. Turned into the chat before the first message, the pane shows the input card and follows nothing.
#   3. The first message, typed in the card, reaches Antigravity, which asks to run its tool.
#   4. While it asks, a message typed in the card is not sent, and the command stays unanswered.
#   5. Allowed in the terminal, the command runs, Antigravity answers and the chat follows the conversation's file.
#   6. The usage of the terminal is Antigravity's: its tokens, and its context with the size of the model's.
#   7. After `/clear` typed in the card the chat is an empty one, and the next message goes to the new conversation, followed.
#   8. After `/resume <id>` typed in the card the chat follows the first conversation again, before any message.
#   9. A line after an exclamation mark is refused in the card, and reaches neither the terminal nor the model.
#  10. The toggle gives the pane back to Antigravity's terminal.
#  11. At a command that runs for ten minutes, the card's Stop ends Antigravity's turn, which is written as canceled.
# Shots go to /out/antigravity-chat/shots, the log to /out/antigravity-chat/antigravity-chat-proof.log. The report ends with the
# count of passed, failed and skipped checks; the exit is 1 when one failed or was skipped, 0 when all passed.
# shellcheck disable=SC2329 # each section below runs through unit and setup
set -uo pipefail
# shellcheck source=agent-env.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/agent-env.sh
# shellcheck source=report.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/report.sh
V=0.1.21
KEPT=$HOME/.gemini/antigravity-cli/brain
# shellcheck disable=SC2034 # read by chat-lib.sh
MODE=antigravity-chat SERVER=antigravity
# A terminal does not inherit the app's environment, so the server's address and the key stand in a script of their own.
prepare_agent() {
  mkdir -p /tmp/bin
  cat > /tmp/bin/agy << EOF
#!/bin/bash
export GOOGLE_GEMINI_BASE_URL=http://127.0.0.1:${PORT[antigravity]} GEMINI_API_KEY=fake-key-for-the-fake-model-server
exec /opt/antigravity/agy "\$@"
EOF
  chmod 755 /tmp/bin/agy
}
# shellcheck source=chat-lib.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/chat-lib.sh

# sessions: the files of the conversations with a message, the one begun last first, by the time their first line holds.
sessions() {
  node -e 'const fs = require("fs");
const begun = process.argv.slice(1).map((file) => [JSON.parse(fs.readFileSync(file, "utf8").split("\n")[0]).created_at ?? "", file]);
for (const [, file] of begun.sort(([a], [b]) => (a < b ? 1 : -1))) console.log(file)' "$KEPT"/*/.system_generated/logs/transcript_full.jsonl 2> /dev/null
}
has_sessions() { [ "$(sessions | wc -l)" = "$1" ]; }
answered() { grep -qF 'Done: fake-tool-ok' "$1"; }
followed() { pgrep -af 'reader-helper follow' | grep -oE "$KEPT/[^ ]+[.]jsonl" | sort -u; }
state_is() { probe_holds "d.terminals.some(t => t.address === \"$TERM_ID\" && JSON.stringify(t.status ?? '').includes('$1'))"; }
states() { probe_now "JSON.stringify(d.terminals.map(t => [t.title, t.status]))"; }

start_antigravity() { start_agent Antigravity antigravity '["/tmp/bin/agy"]' "? for shortcuts"; }
setup "Antigravity takes input in a terminal" start_antigravity
unit "the pane header offers the chat on an Antigravity terminal" check_button Antigravity
unit "the chat opens on an Antigravity nobody wrote to yet" --needs "the pane header offers the chat on an Antigravity terminal" open_chat Antigravity

# asked_to_run <message>: types a message in the card that has Antigravity ask for its tool.
asked_to_run() {
  say "$1"
  wait_for "Antigravity to ask" 60 state_is blocked || { hc read "$TERM_ID" >&2; shot 03-not-asked.png; check_fails "Antigravity did not ask to run its tool: $(states)"; }
}
# allow <conversations>: allows the command in the terminal; that many conversations then have a message, and the newest one is
# followed.
allow() {
  local file
  hc keys "$TERM_ID" enter > /dev/null
  wait_for "$1 conversations" 30 has_sessions "$1" || check_fails "Antigravity has not $1 conversations: $(sessions)"
  file=$(sessions | head -1)
  wait_for "Antigravity's answer in $file" 60 answered "$file" || { hc read "$TERM_ID" >&2; check_fails "Antigravity did not answer in $file"; }
  wait_for "the chat to follow $file" 45 follows_only "$file" || { shot 05-not-followed.png; check_fails "the chat follows '$(followed)', not $file"; }
  wait_for "the card to be idle" 30 card_idle || check_fails "the card did not go back to Send"
}

UNSENT="Not while it asks"
first_message() {
  asked_to_run "$PROMPT"
  sleep 1
  shot 03-asks.png
  fact "the message typed in the card reached Antigravity, which asks to run its tool"
  say "$UNSENT"
  sleep 3
  shot 04-not-sent.png
  state_is blocked || { hc read "$TERM_ID" >&2; check_fails "a message typed while Antigravity asks answered it: $(states)"; }
  if screen_has "$TERM_ID" "$UNSENT"; then check_fails "a message typed while Antigravity asks reached its terminal"; fi
  fact "a message typed while Antigravity asks is not sent, and the command stays unanswered"
  xdotool key ctrl+a BackSpace
  allow 1
  FIRST=$(sessions | head -1)
  sleep 2
  shot 05-first-answer.png
  fact "allowed in the terminal, the command ran and the chat follows the answer in $FIRST"
}
unit "the first message goes to Antigravity, and none while it asks for an approval" --needs "the chat opens on an Antigravity nobody wrote to yet" first_message

usage_shown() {
  wait_for "Antigravity's usage" 45 probe_holds "Object.entries(d.usage ?? {}).some(([terminal, u]) => terminal === \"$TERM_ID\" && u.agent === 'antigravity' && u.context?.size === 1048576 && u.tokens !== null && u.tokens.input + u.tokens.output > 0)" || { shot 05-no-usage.png; check_fails "no usage of Antigravity: $(probe_now "JSON.stringify(d.usage)")"; }
  fact "the usage of the terminal is what Antigravity recorded: $(probe_now "JSON.stringify([d.usage[\"$TERM_ID\"].model, d.usage[\"$TERM_ID\"].tokens, d.usage[\"$TERM_ID\"].context])")"
}
unit "the usage of an Antigravity terminal is what Antigravity recorded" --needs "the first message goes to Antigravity, and none while it asks for an approval" usage_shown

# No title tells that the conversation changed: the chat asks 2 seconds after a message it sent is not shown, and the usage, whose
# follower counts here too, every 30 seconds.
after_clear() {
  say "/clear"
  wait_for "the chat to be empty and the usage to leave the conversation" 65 follows_only "" || { hc read "$TERM_ID" >&2; shot 06-still-followed.png; check_fails "after /clear $(followed) is still followed"; }
  wait_for "the card of the empty chat" 20 card_idle || check_fails "the empty chat shows no card after /clear"
  shot 06-after-clear.png
  fact "after /clear the chat is an empty one"
  asked_to_run "Second one. $PROMPT"
  allow 2
  sleep 2
  shot 07-second-conversation.png
  fact "the next message goes to the second conversation, $(sessions | head -1)"
}
unit "the chat follows Antigravity to a new conversation" --needs "the first message goes to Antigravity, and none while it asks for an approval" after_clear

after_resume() {
  local id=${FIRST#"$KEPT/"}
  say "/resume ${id%%/*}"
  wait_for "the chat and the usage to follow $FIRST" 65 follows_only "$FIRST" || { hc read "$TERM_ID" >&2; shot 08-not-followed.png; check_fails "after /resume the chat follows '$(followed)', not $FIRST"; }
  sleep 2
  shot 08-resumed.png
  fact "after /resume the chat follows the conversation resumed, before any message"
}
unit "the chat follows Antigravity back to a conversation resumed" --needs "the chat follows Antigravity to a new conversation" after_resume

refused() {
  local lines
  lines=$(wc -l < "$FIRST")
  say "!echo by-hand"
  sleep 4
  shot 09-refused.png
  if screen_has "$TERM_ID" by-hand; then check_fails "the line reached Antigravity's terminal"; fi
  if curl -sf "http://127.0.0.1:${PORT[antigravity]}/__mock/requests" | grep -qF by-hand; then check_fails "the line reached the model"; fi
  [ "$(wc -l < "$FIRST")" = "$lines" ] || check_fails "$FIRST has new lines after the refusal"
  fact "a line after an exclamation mark reaches neither Antigravity's terminal nor the model"
  xdotool key ctrl+a BackSpace
  wait_for "the card to be idle" 30 card_idle || check_fails "the card did not go back to Send"
}
unit "a shell command typed in the card is refused" --needs "the chat follows Antigravity back to a conversation resumed" refused

unit "the toggle gives the pane back to Antigravity's terminal" --needs "a shell command typed in the card is refused" back_to_terminal Antigravity
stopped() {
  stop_turn Antigravity state_is blocked
  wait_for "the stop in $FIRST" 10 grep -q '"status":"CANCELED"' "$FIRST" || check_fails "$FIRST holds no stop"
  fact "the stop is written in the conversation's file"
}
unit "Stop ends Antigravity's turn" --needs "the toggle gives the pane back to Antigravity's terminal" stopped

echo "antigravity-chat proof: done"
report_end
