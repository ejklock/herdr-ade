// What the plugin has of Gemini CLI. What it is doing is told by its title (`status-word.ts`).
import { GeminiConversation, GeminiUsageTally, geminiSessionRootOf } from "@herdr-ade/agent-gemini";
import type { HelperRunners, HelperTarget } from "@herdr-ade/agent-port";
import { boundByChoice, recordedUsage, type HarnessAdapter } from "../harness.ts";
import { GEMINI_BIND, GEMINI_CHOICE } from "#bind/gemini.ts";
import { createFollowerBelow, type Clock, type TranscriptFollower } from "#follow/follow.ts";

const follow = (
  { runners, clock }: { runners: HelperRunners; clock: Clock },
  target: HelperTarget,
  transcript: string,
): TranscriptFollower => createFollowerBelow(runners, target, geminiSessionRootOf(transcript), transcript, { clock });

/** Gemini's adapter; its usage is summed from the tokens each message of its conversation file records. */
export const gemini: HarnessAdapter = {
  newConversation: () => new GeminiConversation(),
  usage: recordedUsage({ bind: GEMINI_BIND, agent: "gemini", newTally: () => new GeminiUsageTally(), follow }),
  chat: {
    prompt: undefined,
    requests: undefined,
    session: (wiring) => ({
      ...boundByChoice(GEMINI_BIND, GEMINI_CHOICE, wiring),
      newConversation: () => new GeminiConversation(),
      follow: (target, transcript) => follow(wiring, target, transcript),
      commands: async () => ({ kind: "unknown", reason: "Gemini's commands are not listed to the chat" }),
    }),
  },
};
