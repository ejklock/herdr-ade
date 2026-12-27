// What the plugin has of OpenCode.
import { OpenCodeConversation } from "@herdr-ade/agent-opencode";
import type { HarnessAdapter, SessionWiring } from "../harness.ts";
import { TerminalBinder } from "#bind/bind.ts";
import { ChoiceBinder } from "#bind/choice.ts";
import { OPENCODE_BIND, OPENCODE_CHOICE } from "#bind/opencode.ts";
import type { SessionAdapter } from "#chat-view/session.ts";
import { createRowsFollower } from "#follow/rows.ts";

/** The part of OpenCode's session adapter that binds its terminals, to what a person chose where OpenCode does not tell. */
function openCodeBound({ runners, clock, choices }: SessionWiring): Pick<SessionAdapter, "bind" | "forget" | "choice"> {
  const evidence = new TerminalBinder(OPENCODE_BIND, runners, clock.now);
  const binder = new ChoiceBinder(OPENCODE_CHOICE, evidence, runners, choices);
  return {
    bind: (terminal) => binder.bindTerminal(terminal),
    forget: (terminal) => evidence.forget(terminal),
    choice: {
      list: (target, store, folder) => binder.list(target, store, folder),
      choose: (terminal, store, sessionId) => binder.choose(terminal, store, sessionId),
    },
  };
}

/** OpenCode's adapter. */
export const openCode: HarnessAdapter = {
  newConversation: () => new OpenCodeConversation(),
  usage: undefined,
  chat: {
    prompt: undefined,
    requests: undefined,
    session: (wiring) => ({
      ...openCodeBound(wiring),
      newConversation: () => new OpenCodeConversation(),
      follow: (target, database, session) =>
        createRowsFollower(wiring.runners, target, { database, session }, { clock: wiring.clock }),
      commands: async () => ({ kind: "unknown", reason: "OpenCode's commands are not listed to the chat" }),
    }),
  },
};
