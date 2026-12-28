// What the plugin has of Command Code.
import {
  CommandCodeConversation,
  CommandCodeUsageTally,
  commandCodeSessionRootOf,
} from "@herdr-ade/agent-command-code";
import type { HelperRunners, HelperTarget } from "@herdr-ade/agent-port";
import { boundBy, recordedUsage, type HarnessAdapter } from "../harness.ts";
import { COMMAND_CODE_BIND } from "#bind/command-code.ts";
import { createFollowerBelow, type Clock, type TranscriptFollower } from "#follow/follow.ts";

const follow = (
  { runners, clock }: { runners: HelperRunners; clock: Clock },
  target: HelperTarget,
  transcript: string,
): TranscriptFollower =>
  createFollowerBelow(runners, target, commandCodeSessionRootOf(transcript), transcript, { clock });

/** Command Code's adapter; its usage is summed from what its session file records of each request. */
export const commandCode: HarnessAdapter = {
  newConversation: () => new CommandCodeConversation(),
  usage: recordedUsage({
    bind: COMMAND_CODE_BIND,
    agent: "command-code",
    newTally: () => new CommandCodeUsageTally(),
    follow,
  }),
  chat: {
    prompt: undefined,
    requests: undefined,
    // An exclamation mark counts only when it is typed alone, which `hc` has no way to do: pasted, it goes to the model, and
    // `hc keys` types a 1 for `shift+1`. Measured on 1.100.3 with hc 0.1.23.
    shellKeys: [],
    writesLate: true,
    session: (wiring) => ({
      ...boundBy(COMMAND_CODE_BIND, wiring),
      newConversation: () => new CommandCodeConversation(),
      follow: (target, transcript) => follow(wiring, target, transcript),
      commands: async () => ({ kind: "unknown", reason: "Command Code's commands are not listed to the chat" }),
    }),
  },
};
