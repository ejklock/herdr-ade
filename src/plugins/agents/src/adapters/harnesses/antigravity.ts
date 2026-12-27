// What the plugin has of Antigravity CLI.
import { AntigravityConversation, AntigravityUsageTally, antigravityBrainOf } from "@herdr-ade/agent-antigravity";
import type { HelperRunners, HelperTarget } from "@herdr-ade/agent-port";
import { boundBy, recordedUsage, type HarnessAdapter } from "../harness.ts";
import { ANTIGRAVITY_BIND } from "#bind/antigravity.ts";
import { createFollowerBelow, type Clock, type TranscriptFollower } from "#follow/follow.ts";

const follow = (
  { runners, clock }: { runners: HelperRunners; clock: Clock },
  target: HelperTarget,
  transcript: string,
): TranscriptFollower => createFollowerBelow(runners, target, antigravityBrainOf(transcript), transcript, { clock });

/**
 * No keys: agy 1.6.4 opens its shell mode only for a typed exclamation mark, which `hc keys` cannot press (`shift+1` types
 * `1` there), and one pasted before the command goes to the model with it.
 */
const SHELL_KEYS: readonly string[] = [];

/** Antigravity's adapter; its usage is summed from what its conversation file records of each step. */
export const antigravity: HarnessAdapter = {
  newConversation: () => new AntigravityConversation(),
  usage: recordedUsage({
    bind: ANTIGRAVITY_BIND,
    agent: "antigravity",
    newTally: () => new AntigravityUsageTally(),
    follow,
  }),
  chat: {
    prompt: undefined,
    requests: undefined,
    shellKeys: SHELL_KEYS,
    session: (wiring) => ({
      ...boundBy(ANTIGRAVITY_BIND, wiring),
      newConversation: () => new AntigravityConversation(),
      follow: (target, transcript) => follow(wiring, target, transcript),
      commands: async () => ({ kind: "unknown", reason: "Antigravity's commands are not listed to the chat" }),
    }),
  },
};
