// What the plugin has of Pi and of the agents that keep its format: PiG, oh-my-pi and Prime. They differ in how a terminal
// is bound to its session; the session file is read the same way.
import { PiConversation, PiUsageTally, piRequestKeys, piSessionRootOf, readPiRequest } from "@herdr-ade/agent-pi";
import type { HelperRunners, HelperTarget, RequestAdapter } from "@herdr-ade/agent-port";
import { boundBy, recordedUsage, type HarnessAdapter } from "../harness.ts";
import type { BindHarness } from "#bind/bind.ts";
import { OH_MY_PI_BIND, PIG_BIND, PI_BIND, PRIME_BIND } from "#bind/pi.ts";
import { createFollowerBelow, type Clock, type TranscriptFollower } from "#follow/follow.ts";

const follow = (
  { runners, clock }: { runners: HelperRunners; clock: Clock },
  target: HelperTarget,
  transcript: string,
): TranscriptFollower => createFollowerBelow(runners, target, piSessionRootOf(transcript), transcript, { clock });

/**
 * An agent of Pi's format: how its terminals are bound, its name in a usage snapshot and the one a person reads, and how
 * its questions are read; absent for one whose question dialog no capture shows.
 */
type PiFormatAgent = { bind: BindHarness; agent: string; name: string; requests?: RequestAdapter };

/** The adapter of an agent of Pi's format; its usage is what its session file records, summed over the whole file. */
const adapterOf = ({ bind, agent, name, requests }: PiFormatAgent): HarnessAdapter => ({
  newConversation: () => new PiConversation(),
  usage: recordedUsage({ bind, agent, newTally: () => new PiUsageTally(), follow }),
  chat: {
    prompt: undefined,
    requests,
    session: (wiring) => ({
      ...boundBy(bind, wiring),
      newConversation: () => new PiConversation(),
      follow: (target, transcript) => follow(wiring, target, transcript),
      commands: async () => ({ kind: "unknown", reason: `${name}'s commands are not listed to the chat` }),
    }),
  },
});

export const pi: HarnessAdapter = adapterOf({
  bind: PI_BIND,
  agent: "pi",
  name: "Pi",
  requests: { read: readPiRequest, keys: piRequestKeys },
});
export const pig: HarnessAdapter = adapterOf({ bind: PIG_BIND, agent: "pig", name: "PiG" });
export const ohMyPi: HarnessAdapter = adapterOf({ bind: OH_MY_PI_BIND, agent: "oh-my-pi", name: "oh-my-pi" });
export const prime: HarnessAdapter = adapterOf({ bind: PRIME_BIND, agent: "prime", name: "Prime" });
