// What the plugin has of GitHub Copilot CLI.
import { CopilotConversation, CopilotUsageTally, copilotSessionRootOf } from "@herdr-ade/agent-copilot";
import type { HelperRunners, HelperTarget } from "@herdr-ade/agent-port";
import { boundBy, recordedUsage, type HarnessAdapter } from "../harness.ts";
import { COPILOT_BIND } from "#bind/copilot.ts";
import { createFollowerBelow, type Clock, type TranscriptFollower } from "#follow/follow.ts";

const follow = (
  { runners, clock }: { runners: HelperRunners; clock: Clock },
  target: HelperTarget,
  transcript: string,
): TranscriptFollower => createFollowerBelow(runners, target, copilotSessionRootOf(transcript), transcript, { clock });

/** Copilot's adapter; its usage is summed from the tokens of each request its session file records. */
export const copilot: HarnessAdapter = {
  newConversation: () => new CopilotConversation(),
  usage: recordedUsage({ bind: COPILOT_BIND, agent: "copilot", newTally: () => new CopilotUsageTally(), follow }),
  chat: {
    prompt: undefined,
    requests: undefined,
    session: (wiring) => ({
      ...boundBy(COPILOT_BIND, wiring),
      newConversation: () => new CopilotConversation(),
      follow: (target, transcript) => follow(wiring, target, transcript),
      commands: async () => ({ kind: "unknown", reason: "Copilot's commands are not listed to the chat" }),
    }),
  },
};
