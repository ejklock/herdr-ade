#!/bin/bash
# Sourced inside the container: gives each agent its own fake model server and its provider config, with a dummy
# key and no network. Ports: Claude Code 8787, Pi, the agents of its format, Kimi Code, Crush, Hermes, Command Code and goose 8788, OpenCode 8789, Codex 8790, Gemini 8791, Copilot 8792, Grok 8793, Antigravity 8794 (the container's own loopback). `opencode2` is
# OpenCode 2.x, which names its shell tool otherwise.
export HOME=/root
WORK=/work
# shellcheck disable=SC2034 # read by turn.sh and herdr.sh, which source this file
PROMPT=$(node -p 'require("/agents/replies.json").prompt')
declare -A PORT=([claude]=8787 [pi]=8788 [prime]=8788 [kimi]=8788 [crush]=8788 [hermes]=8788 [command-code]=8788 [goose]=8788 [opencode]=8789 [opencode2]=8789 [codex]=8790 [gemini]=8791 [copilot]=8792 [grok]=8793 [antigravity]=8794)

# serve <agent>: starts the fake server with that agent's canned replies and waits until it answers.
serve() {
  local agent=$1
  node /opt/fake-server/serve.mjs "$agent" "${PORT[$agent]}" /agents/replies.json > "/tmp/server-$agent.log" 2>&1 &
  for _ in $(seq 100); do
    curl -sf "http://127.0.0.1:${PORT[$agent]}/__mock/requests" > /dev/null && return 0
    sleep 0.1
  done
  echo "the fake model server for $agent did not start:" >&2; cat "/tmp/server-$agent.log" >&2; return 1
}

# server_got_tool_result <agent>: true once the agent's fake server was sent the tool's output back.
server_got_tool_result() {
  node /agents/verify.mjs server "${PORT[$1]}"
}

# configure <agent>: puts the agent's provider config in its documented place under HOME.
configure() {
  mkdir -p "$WORK"
  case $1 in
    claude) mkdir -p "$HOME/.claude"; cp /agents/claude/settings.json "$HOME/.claude/settings.json" ;;
    pi) mkdir -p "$HOME/.pi/agent"; cp /agents/pi/models.json /agents/pi/settings.json "$HOME/.pi/agent/" ;;
    opencode) mkdir -p "$HOME/.config/opencode"; cp /agents/opencode/opencode.json "$HOME/.config/opencode/opencode.json" ;;
    codex) mkdir -p "$HOME/.codex"; cp /agents/codex/config.toml "$HOME/.codex/config.toml" ;;
    gemini)
      mkdir -p "$HOME/.gemini"; cp /agents/gemini/settings.json /agents/gemini/trustedFolders.json "$HOME/.gemini/"
      # Gemini reads its key and its server from the environment or from this file; a terminal does not inherit the app's.
      printf 'GEMINI_API_KEY=%s\nGOOGLE_GEMINI_BASE_URL=%s\n' fake-key-for-the-fake-model-server "http://127.0.0.1:${PORT[gemini]}" > "$HOME/.gemini/.env" ;;
    copilot) mkdir -p "$HOME/.copilot"; cp /agents/copilot/config.json "$HOME/.copilot/config.json" ;;
    goose) mkdir -p "$HOME/.config/goose"; cp /agents/goose/config.yaml "$HOME/.config/goose/config.yaml" ;;
    grok) mkdir -p "$HOME/.grok"; cp /agents/grok/config.toml "$HOME/.grok/config.toml" ;;
    antigravity)
      mkdir -p "$HOME/.gemini/antigravity-cli/cache"
      cp /agents/antigravity/settings.json "$HOME/.gemini/antigravity-cli/settings.json"
      cp /agents/antigravity/onboarding.json "$HOME/.gemini/antigravity-cli/cache/onboarding.json" ;;
    opencode2)
      mkdir -p "$HOME/.config/opencode"
      sed 's/"bash": "allow"/"*": "allow"/' /agents/opencode/opencode.json > "$HOME/.config/opencode/opencode.json" ;;
  esac
}

# skip_claude_first_run: interactive Claude Code otherwise opens with the theme picker, a connectivity check against
# api.anthropic.com (which fails offline), the custom key approval and the folder trust. ~/.claude.json is Claude
# Code's own internal state, not a documented setting; only the Herdr mode needs it, as claude -p shows none of these.
skip_claude_first_run() {
  cp /agents/claude/claude.json "$HOME/.claude.json"
}

# newest <dir> <name pattern>: the most recently written matching file below the folder.
newest() {
  find "$1" -name "$2" -type f -printf '%T@ %p\n' | sort -rn | head -1 | cut -d' ' -f2-
}

# save_transcript <agent>: copies the agent's own record of the turn to /out/transcripts and checks that it holds
# the prompt, the tool call, the tool result and the final text.
save_transcript() {
  local file id
  mkdir -p /out/transcripts
  case $1 in
    claude) file=/out/transcripts/claude.jsonl; cp "$(newest "$HOME/.claude/projects" '*.jsonl')" "$file" ;;
    pi) file=/out/transcripts/pi.jsonl; cp "$(newest "$HOME/.pi/agent/sessions" '*.jsonl')" "$file" ;;
    opencode)
      file=/out/transcripts/opencode.json
      id=$(cd "$WORK" && opencode session list 2>/dev/null | grep -o 'ses_[A-Za-z0-9]*' | head -1) || true
      if [ -z "$id" ]; then
        echo "opencode session list shows no session for $WORK, so there is nothing to export" >&2
        return 1
      fi
      (cd "$WORK" && opencode export "$id") > "$file" ;;
  esac
  node /agents/verify.mjs transcript "$1" "$file"
  echo "transcript: $file ($(wc -c < "$file") bytes, prompt, tool call, tool result and final text present)"
}
