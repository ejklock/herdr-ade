// Pi's adapter of the conversation port: turns the session lines the follower delivers into the turns a chat view
// draws. This is the one file that knows Pi's line shapes. It only maps the lines it is given: it runs no command and
// reads no file.
//
// Each line is one JSON entry with an `id` and a `parentId`; the entries form a tree, and the conversation shown is the
// branch that ends at the latest entry written (Pi appends each new entry under the entry it is at, so the last line is
// where the person is). A message entry holds a `user`, `assistant` or `toolResult` message: an assistant message holds
// every text, reasoning and tool call block of the model's answer (none at all when the request failed or was stopped
// before the first word), and each tool result is an entry of its own. The session header has an `id` too, the session's
// UUID, and no parent, so it is a root of its own that the chain never reaches. It and the entries that carry no message
// (model and thinking changes, labels, names, extension data) add nothing to the conversation.
//
// PiG, oh-my-pi and Prime keep this format, and oh-my-pi adds to it. An entry of a call to the model beside the
// conversation hangs off an earlier entry and names where the person is in `activeLeafId`, null when the conversation is
// empty; `/clear` writes a `reset_boundary`, and the conversation shown starts after it; and a message under the person's
// name that the agent wrote says so.
import {
  BranchConversation,
  callItems,
  compactionNotice,
  contentOf,
  elidedOf,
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
import type { ImageReference, NoticeItem, ToolResult, TurnItem } from "@herdr-ade/agent-port";
import { recordedOf, toolViewOf, type Recorded } from "./tool-views.ts";

/** The result of a tool call, as the line that carries it holds it, with what was recorded beside it. */
type Answer = { result: ToolResult; recorded: Recorded };

type Entry = BranchEntry<Answer>;

/** What Pi writes as the stop reason of an assistant message that wants its tool calls answered before it goes on. */
const TOOL_USE = "toolUse";
/** What Pi writes as the stop reason of an assistant message the person stopped. */
const ABORTED = "aborted";
/** Base64 text is four characters for every three bytes. */
const BASE64_RATIO = 3 / 4;

/**
 * The reference to an image block's data. Pi writes an image as `{type, data, mimeType}` with the data in base64; the
 * helper replaces that block by its image reference, whatever the data's size, and a helper of an older version left
 * the data out only when it was over 64 KiB. Either way only an image whose data was left out can be fetched later.
 *
 * @param {unknown} block - One content block of a message or a result.
 * @returns {ImageReference | undefined} The line, byte range, media type and size of the data (the decoded size; from
 *   an older helper's elided data, up to two bytes less than the padding says); undefined for any other block, an
 *   image whose data lies in the line, and one with no media type.
 */
function imageOf(block: unknown): ImageReference | undefined {
  const reference = imageReferenceOf(block);
  if (reference !== undefined) return reference;
  if (!isFields(block) || block.type !== "image" || !isName(block.mimeType)) return undefined;
  const data = elidedOf(block.data);
  if (data === undefined) return undefined;
  return {
    kind: "image",
    line: data.line,
    start: data.start,
    end: data.end,
    mediaType: block.mimeType,
    bytes: Math.floor(data.bytes * BASE64_RATIO),
  };
}

const messageOf = (line: Fields): Fields => (isFields(line.message) ? line.message : {});

const NO_ANSWER = { result: null, recorded: {} };

/** The items of one block of an assistant message; reasoning and blocks of an unknown type have none. */
function agentItem(id: string, block: unknown): TurnItem[] {
  if (!isFields(block)) return [];
  if (block.type === "text") return textItem(id, block);
  if (block.type !== "toolCall") return [];
  return callItems(id, { callId: block.id, name: block.name, input: block.arguments }, (call) =>
    toolViewOf(call, NO_ANSWER),
  );
}

/** The items of an assistant message, one per block that shows, in block order. */
const agentItems = (entryId: string, content: unknown): TurnItem[] =>
  (Array.isArray(content) ? content : []).flatMap((block, index) => agentItem(`${entryId}:${index}`, block));

/**
 * The notice an assistant message leaves when the person stopped it: Pi writes such a message with the stop reason
 * `aborted`, and with no content at all when it was stopped before the first word. Its text is the first line of Pi's
 * reason that holds text: a provider can append its raw reply after that line, which is not for the person to read.
 */
function interruption(id: string, message: Fields): NoticeItem[] {
  if (message.stopReason !== ABORTED) return [];
  const said =
    typeof message.errorMessage === "string"
      ? (message.errorMessage
          .split(/\r?\n/)
          .map((line) => line.trim())
          .find((line) => line !== "") ?? "")
      : "";
  return [interruptedNotice(`${id}:interrupted`, said === "" ? undefined : said)];
}

/** The result of the tool call a `toolResult` message answers; none for a message that names no call. */
function answersOf(message: Fields): Entry["answers"] {
  if (!isName(message.toolCallId)) return [];
  const { body, images } = contentOf(message.content, imageOf);
  return [
    {
      callId: message.toolCallId,
      answer: { result: { body, isError: message.isError === true, images }, recorded: recordedOf(message.details) },
    },
  ];
}

type Added = Pick<Entry, "items" | "answers">;
const NOTHING: Added = { items: [], answers: [] };

/** Whether a message under the person's name is one oh-my-pi wrote itself, to have the model go on. */
const isOfAgent = (message: Fields): boolean => message.attribution === "agent" || message.synthetic === true;

/** What a message entry adds; a shell command the person ran, and any other role, add nothing. */
function addedByMessage(message: Fields, id: string): Added {
  switch (message.role) {
    case "user":
      if (isOfAgent(message)) return NOTHING;
      return { items: personItems(id, contentOf(message.content, imageOf)), answers: [] };
    case "assistant":
      return { items: [...agentItems(id, message.content), ...interruption(id, message)], answers: [] };
    case "toolResult":
      return { items: [], answers: answersOf(message) };
    default:
      return NOTHING;
  }
}

/** What an entry adds to the conversation. */
function addedBy(line: Fields, id: string): Added {
  switch (line.type) {
    case "message":
      return addedByMessage(messageOf(line), id);
    case "compaction":
      return { items: [compactionNotice(id)], answers: [] };
    default:
      return NOTHING;
  }
}

/** Whether an assistant message ends the turn it is in: it does unless it asked for tool calls. */
const endsTurn = (stopReason: string | null): boolean => stopReason !== null && stopReason !== TOOL_USE;

/** What an entry adds to the conversation, and where it stands in the tree. */
function entryOf(line: Fields): Entry | undefined {
  const { id } = line;
  if (!isName(id)) return undefined;
  const message = messageOf(line);
  const isAssistant = line.type === "message" && message.role === "assistant";
  return {
    id,
    parent: nameOrNull(line.parentId),
    tip: line.activeLeafId === undefined ? id : nameOrNull(line.activeLeafId),
    isBoundary: line.type === "reset_boundary",
    at: timeOf(line.timestamp),
    ends: isAssistant ? endsTurn(nameOrNull(message.stopReason)) : undefined,
    ...addedBy(line, id),
  };
}

const READER: EntryReader<Answer> = {
  entryOf,
  settle: (call, answer) => ({ ...call, result: answer.result, view: toolViewOf(call, answer) }),
};

/** Pi's conversation. */
export class PiConversation extends BranchConversation<Answer> {
  /** @param {BranchConversationOptions} [options] - The JSON reader to use in place of `JSON.parse`. */
  constructor(options?: BranchConversationOptions) {
    super(READER, options);
  }
}
