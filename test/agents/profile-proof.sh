#!/bin/bash
# Runs in the chat's Docker harness (run.sh profile): a feature's battery, the time and the resources each of its moments takes
# in Herdr 0.1.21. PROFILE_FEATURE names the feature (chat) and PROFILE_ROUNDS how many times each moment is read (3).
# Every mod of this repository that is installed is metered first (profile/meter.mjs), and the app is started again, so that no copy of a mod from before
# the meter is left in its memory. It judges no number: a moment fails only when the app was not where the moment says.
# The tables go to /out/profile/result.md, their numbers to result.json, and what they are made from to the .jsonl files.
# shellcheck disable=SC2034,SC2329 # chat-lib.sh reads what is set and calls what is defined here
set -uo pipefail
# shellcheck source=agent-env.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/agent-env.sh
# shellcheck source=report.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/report.sh
V=0.1.21 MODE=profile SERVER=claude
FEATURE=${PROFILE_FEATURE:-chat}
export HERDR_APP_BENCH=/out/profile/bench.jsonl
prepare_agent() {
  skip_claude_first_run
  git init -q -b main /work
  printf '#!/bin/bash\nprintf "\\033]7;file://localhost/work\\007"\ncd /work\nexec claude\n' > /tmp/claude-in-work
  chmod +x /tmp/claude-in-work
}
followed() { :; }
# The app draws on the machine's graphics card when run.sh hands one over, as it does on a desktop: Xvfb draws on the processor
# alone, so the display is then an Xwayland in a weston with no monitor. weston's kiosk shell is not used: it crashed under it.
export PROFILE_DRAWN_BY="the processor"
if compgen -G "/dev/dri/renderD*" > /dev/null; then
  start_display() {
    weston --backend=headless --renderer=gl --width=1600 --height=1000 --socket=battery --idle-time=0 > /tmp/weston.log 2>&1 &
    wait_for "the display's compositor" 20 test -S "$XDG_RUNTIME_DIR/battery" || { cat /tmp/weston.log >&2; harness_fails "weston did not start"; }
    WAYLAND_DISPLAY=battery Xwayland :99 -geometry 1600x1000 > /tmp/xwayland.log 2>&1 &
    PROFILE_DRAWN_BY=$(sed -n 's/.*GL renderer: //p' /tmp/weston.log | head -1)
  }
fi
# shellcheck source=chat-lib.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/chat-lib.sh
export H

app_stopped() { ! "$H" status; }
meter_mods() {
  local bundle mod
  for mod in "$COPY"/build/*/mods/*/; do
    mod=$(basename "$mod")
    bundle=$HERDR_APP_HOME/mods/$mod/main.js
    [ -f "$bundle" ] || continue
    node /agents/profile/meter.mjs "$bundle" "$mod" "$OUT/draws.jsonl" || harness_fails "the mod $mod has no meter"
  done
  pkill -f "^([^ ]*/)?$H\$"
  wait_for "the app to stop" 20 app_stopped || harness_fails "the app did not stop"
  rm -f "$HERDR_APP_BENCH" "$OUT/draws.jsonl"
  setsid nohup "$H" > /tmp/app.log 2>&1 &
  wait_for "the app window" 60 "$H" status || harness_fails "the app did not start again"
  wait_for "the metered mods" 30 status_is 's.layout === "Workspaces" && s.errors.length === 0' || { $H status >&2; harness_fails "the metered mods did not load"; }
  xdotool windowsize "$(xdotool search --onlyvisible --name Herdr | head -1)" 1440 900
}
setup "every installed mod is metered and the app starts again with them" meter_mods

read_moments() {
  local status=0
  node --experimental-strip-types --no-warnings /agents/profile/run.mjs "$FEATURE" "$OUT" > /tmp/moments.log 2>&1 || status=$?
  cat /tmp/moments.log
  $H shot "$SHOTS/end.png" > /dev/null
  report_node_checks /tmp/moments.log "$status"
}
unit "each moment of the feature is read" --needs "every installed mod is metered and the app starts again with them" read_moments
[ ! -f "$OUT/result.md" ] || cat "$OUT/result.md"

report_end
