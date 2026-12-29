// What the plugin has of Claude Code.
import {
  ClaudeCodeConversation,
  claudeCodeRequestKeys,
  listSubAgentIds,
  readClaudeCodeCommands,
  readClaudeCodeLimits,
  readClaudeCodePrompt,
  readClaudeCodeRequest,
  subAgentTranscript,
} from "@herdr-ade/agent-claude-code";
import { boundBy, type HarnessAdapter, type UsageSupport } from "../harness.ts";
import { TerminalBinder } from "#bind/bind.ts";
import { CLAUDE_CODE_BIND } from "#bind/claude-code.ts";
import { createTranscriptFollower } from "#follow/follow.ts";
import { ClaudeUsage } from "#usage/claude-usage.ts";
import { ClaudeWatch } from "#usage/claude-watch.ts";
import { SharedLimits } from "#usage/shared-limits.ts";

const USAGE: UsageSupport = {
  watcher: ({ runners, clock, hc, exec, host }) => {
    const binder = new TerminalBinder(CLAUDE_CODE_BIND, runners, clock.now);
    const usage = new ClaudeUsage(runners, host);
    const limits = new SharedLimits((target) => readClaudeCodeLimits(exec, target), clock.now);
    return (target, publish, before) =>
      new ClaudeWatch(
        {
          hc,
          bind: (terminal) => binder.bindTerminal(terminal),
          follow: (followed, transcript, options) =>
            createTranscriptFollower(runners, followed, transcript, { ...options, clock }),
          totals: (counted, transcript, since) => usage.read(counted, transcript, since),
          limits: (target) => limits.read(target),
          clock,
        },
        target,
        publish,
        before,
      );
  },
};

/** Claude Code's adapter. */
export const claudeCode: HarnessAdapter = {
  newConversation: () => new ClaudeCodeConversation(),
  usage: USAGE,
  chat: {
    prompt: readClaudeCodePrompt,
    requests: { read: readClaudeCodeRequest, keys: claudeCodeRequestKeys },
    session: (wiring) => ({
      ...boundBy(CLAUDE_CODE_BIND, wiring),
      newConversation: () => new ClaudeCodeConversation(),
      follow: (target, transcript) =>
        createTranscriptFollower(wiring.runners, target, transcript, { clock: wiring.clock }),
      commands: (target) => readClaudeCodeCommands(wiring.exec, target),
      subAgents: {
        list: (target, transcript) => listSubAgentIds(wiring.runners, target, transcript),
        path: subAgentTranscript,
        follow: (target, path) => createTranscriptFollower(wiring.runners, target, path, { clock: wiring.clock }),
        newConversation: () => new ClaudeCodeConversation({ subAgent: true }),
      },
    }),
  },
};
