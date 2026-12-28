// Command Code's adapter of the conversation port: turns the lines of a session's file into the turns a chat view draws.
//
// Each line is one JSON entry with an `id` and a `parentId`; the entries form a tree, and going back to an earlier message
// (`/rewind`) goes on from it in the same file. A message entry holds a `user` or an `assistant` message. What is under `user`
// is not all the person's: `meta.source` tells who wrote it, `user`, `steering` (sent while the agent worked) and `followup`
// (sent on after the turn) for the person, `tool` for results, others for what the agent tells itself. A request that failed is
// told under `user` with no source at all.
//
// Command Code writes a step when it is over: the person's message, the agent's answer and the results of its tools come
// together, and nothing of a step is in the file while it runs. Shapes are those of 1.100.3.
import {
  BranchConversation,
  callItems,
  compactionNotice,
  contentOf,
  firstTextOf,
  imageReferenceOf,
  interruptedNotice,
  isFields,
  isName,
  nameOrNull,
  personItems,
  textItem,
  timeOf,
  type BranchConversationOptions,
  type BranchEntry,
  type EntryReader,
  type Fields,
} from "@herdr-ade/agent-kit";
import type { TurnItem } from "@herdr-ade/agent-port";
import { agentEndIn, hasFailed, isRefused, isStopped, leftAtWork } from "./results.ts";
import { toolViewOf } from "./tool-views.ts";

/** What answered a call: the text the model was given, with its pictures. */
type Answer = ReturnType<typeof contentOf>;

type Entry = BranchEntry<Answer>;
type Added = Pick<Entry, "items" | "answers" | "ends"> & Partial<Pick<Entry, "agentEnds">>;

const NOTHING: Added = { items: [], answers: [], ends: undefined };

const PERSON: ReadonlySet<unknown> = new Set(["user", "steering", "followup"]);
const TOOL = "tool";
/** What a message that tells how a sub-agent of the background ended has as its source, before the sub-agent's id. */
const AGENT_ENDED = "background-agent:";
const FAILED_REQUEST = /^Error: /;

const textOf = (answer: Answer): string => firstTextOf({ ...answer, isError: false });
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

/** The item of one block of an answer; the agent's thoughts and a block of an unknown type have none. */
function agentItem(id: string, block: unknown): TurnItem[] {
  if (!isFields(block)) return [];
  if (block.type === "text") return textItem(id, block);
  if (block.type !== "tool_use") return [];
  return callItems(id, { callId: block.id, name: block.name, input: block.input }, (call) =>
    toolViewOf({ ...call, result: null }),
  );
}

/** What an answer adds; it ends its turn unless it asks for a tool. */
function addedByAnswer(id: string, content: readonly unknown[]): Added {
  const items = content.flatMap((block, index) => agentItem(`${id}:${index}`, block));
  return { items, answers: [], ends: !items.some(({ kind }) => kind === "tool-call") };
}

/**
 * What the results of a step's calls add. The turn is over when the person stopped the agent, or did not allow a call; when the
 * agent goes on after a refusal, its next answer says so.
 */
function addedByResults(id: string, content: readonly unknown[]): Added {
  const answers = content.flatMap((block) =>
    isFields(block) && isName(block.tool_use_id)
      ? [{ callId: block.tool_use_id, answer: contentOf(block.content, imageReferenceOf) }]
      : [],
  );
  const texts = answers.map(({ answer }) => textOf(answer));
  const wasStopped = texts.some(isStopped);
  return {
    items: wasStopped ? [interruptedNotice(`${id}:interrupted`)] : [],
    answers,
    ends: wasStopped || texts.some(isRefused) ? true : undefined,
    agentEnds: texts.flatMap(agentEndIn),
  };
}

/** What a message no source is told of adds: a request that failed, in the agent's words, else what the person said. */
function addedByUnnamed(id: string, content: unknown): Added {
  const said = contentOf(content, imageReferenceOf);
  if (!FAILED_REQUEST.test(textOf(said))) return { ...NOTHING, items: personItems(id, said) };
  return { ...NOTHING, items: [{ kind: "agent-text", id, body: said.body }], ends: true };
}

/** What a message under the person's role adds, by who wrote it. */
function addedByUser(id: string, { content, meta }: Fields): Added {
  const { source, isMeta, isSummary }: Fields = isFields(meta) ? meta : {};
  if (source === TOOL) return addedByResults(id, listOf(content));
  if (isName(source) && source.startsWith(AGENT_ENDED))
    return { ...NOTHING, agentEnds: agentEndIn(textOf(contentOf(content, imageReferenceOf))) };
  if (isMeta === true || isSummary === true) return NOTHING;
  if (source === undefined) return addedByUnnamed(id, content);
  return PERSON.has(source) ? { ...NOTHING, items: personItems(id, contentOf(content, imageReferenceOf)) } : NOTHING;
}

function addedBy({ type, message }: Fields, id: string): Added {
  if (type === "compaction") return { ...NOTHING, items: [compactionNotice(id)] };
  if (type !== "message" || !isFields(message)) return NOTHING;
  if (message.role === "assistant") return addedByAnswer(id, listOf(message.content));
  return message.role === "user" ? addedByUser(id, message) : NOTHING;
}

/** What an entry adds, and where it stands in the tree; the file's first line, which tells of the session, is none. */
function entryOf(line: Fields): Entry | undefined {
  const { id, type } = line;
  if (!isName(id) || type === "session") return undefined;
  const at = timeOf(line.timestamp);
  return { id, parent: nameOrNull(line.parentId), tip: id, isBoundary: false, at, ...addedBy(line, id) };
}

const READER: EntryReader<Answer> = {
  entryOf,
  settle(call, answer) {
    const result = { ...answer, isError: hasFailed(call.name, textOf(answer)) };
    return { ...call, result, view: toolViewOf({ name: call.name, input: call.input, result }) };
  },
  startedBy: (answer) => leftAtWork(textOf(answer)),
};

/** Command Code's conversation. */
export class CommandCodeConversation extends BranchConversation<Answer> {
  /** @param {BranchConversationOptions} [options] - The JSON reader to use in place of `JSON.parse`. */
  constructor(options?: BranchConversationOptions) {
    super(READER, options);
  }
}
