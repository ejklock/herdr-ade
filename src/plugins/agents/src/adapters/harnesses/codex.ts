// What the plugin has of Codex.
import { CodexConversation, CodexUsageTally, codexSessionRootOf } from "@herdr-ade/agent-codex";
import type { HelperRunners, HelperTarget } from "@herdr-ade/agent-port";
import { boundByChoice, recordedUsage, type HarnessAdapter } from "../harness.ts";
import { CODEX_BIND, CODEX_CHOICE } from "#bind/codex.ts";
import { createFollowerBelow, type Clock, type TranscriptFollower } from "#follow/follow.ts";

const follow = (
  { runners, clock }: { runners: HelperRunners; clock: Clock },
  target: HelperTarget,
  transcript: string,
): TranscriptFollower => createFollowerBelow(runners, target, codexSessionRootOf(transcript), transcript, { clock });

/** Codex's adapter; its usage is what its session file records last: the tokens, the context and the account's limits. */
export const codex: HarnessAdapter = {
  newConversation: () => new CodexConversation(),
  usage: recordedUsage({ bind: CODEX_BIND, agent: "codex", newTally: () => new CodexUsageTally(), follow }),
  chat: {
    prompt: undefined,
    requests: undefined,
    session: (wiring) => ({
      ...boundByChoice(CODEX_BIND, CODEX_CHOICE, wiring),
      newConversation: () => new CodexConversation(),
      follow: (target, transcript) => follow(wiring, target, transcript),
      commands: async () => ({ kind: "unknown", reason: "Codex's commands are not listed to the chat" }),
    }),
  },
};
