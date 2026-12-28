// Hermes' adapter of the conversation port: turns the messages of a session, as the reader helper's `hermes-rows` gives them,
// into the turns a chat view draws. `records.ts` knows what a message says. A tool's answer, and the report of a sub-agent,
// come in messages of their own.
import { ToldConversation, type MessageReader, type ToldConversationOptions } from "@herdr-ade/agent-kit";
import { entryOf } from "./records.ts";
import { resultOf, startedBy, toolViewOf, type Outcome } from "./tool-views.ts";

const READER: MessageReader<Outcome> = {
  entryOf,
  settle(call, outcome) {
    const result = resultOf(outcome);
    return { ...call, result, view: toolViewOf({ name: call.name, input: call.input, outcome, result }) };
  },
  startedBy,
};

/** Hermes' conversation. */
export class HermesConversation extends ToldConversation<Outcome> {
  /** @param {ToldConversationOptions} [options] - The JSON reader to use in place of `JSON.parse`. */
  constructor(options?: ToldConversationOptions) {
    super(READER, options);
  }
}
