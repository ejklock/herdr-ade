// What the plugin has of Grok.
import { GrokConversation, GrokUsageTally, grokSessionRootOf } from "@herdr-ade/agent-grok";
import type { HelperRunners, HelperTarget } from "@herdr-ade/agent-port";
import { boundBy, recordedUsage, type HarnessAdapter } from "../harness.ts";
import { GROK_BIND } from "#bind/grok.ts";
import { createFollowerBelow, type Clock, type TranscriptFollower } from "#follow/follow.ts";

const follow = (
  { runners, clock }: { runners: HelperRunners; clock: Clock },
  target: HelperTarget,
  transcript: string,
): TranscriptFollower => createFollowerBelow(runners, target, grokSessionRootOf(transcript), transcript, { clock });

/** What stops Grok's turn. Measured on 1.0.116, where Herdr's own stop, Esc, left it working. */
const STOP_KEYS = ["ctrl+c"];

/**
 * What types an exclamation mark into the prompt, which opens its shell mode. Measured on 1.0.116: one pasted before the
 * command, as `hc send` does, goes to the model with it.
 */
const SHELL_KEYS = ["shift+1"];

/** Grok's adapter; its usage is summed from what its session file records at the end of each turn. */
export const grok: HarnessAdapter = {
  newConversation: () => new GrokConversation(),
  usage: recordedUsage({
    bind: GROK_BIND,
    agent: "grok",
    newTally: (windowSize) => new GrokUsageTally(windowSize),
    follow,
  }),
  chat: {
    prompt: undefined,
    requests: undefined,
    stopKeys: STOP_KEYS,
    shellKeys: SHELL_KEYS,
    session: (wiring) => ({
      ...boundBy(GROK_BIND, wiring),
      newConversation: () => new GrokConversation(),
      follow: (target, transcript) => follow(wiring, target, transcript),
      commands: async () => ({ kind: "unknown", reason: "Grok's commands are not listed to the chat" }),
    }),
  },
};
