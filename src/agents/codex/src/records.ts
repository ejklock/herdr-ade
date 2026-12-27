// What each line of a Codex session file adds to the conversation. This is the one file that knows the shapes of the
// lines; `transcript.ts` puts what it reads together.
//
// Each line is `{timestamp, type, payload}`. What the model was sent and answered is a `response_item`; what happened is an
// `event_msg`. Codex writes most things in both, and which events it keeps depends on the session (`history_mode` in its
// first line, read in codex-rs/rollout/src/policy.rs of 0.180.0): a `paginated` one keeps an `item_completed` event for
// each message and each tool that ended, a `legacy` one keeps `user_message`, `agent_message` and `patch_apply_end`. No
// session keeps both kinds, so both are read and nothing is told twice. The calls are read from their `response_item`,
// which is written before the tool runs. Reasoning, the instructions and the state of the session add nothing.
import {
  OTHER_VIEW,
  addValue,
  callItems,
  compactionNotice,
  interruptedNotice,
  isFields,
  isName,
  nameOf,
  personItems,
  timeOf,
  type Fields,
} from "@herdr-ade/agent-kit";
import type { AgentTextItem, FollowLine, TextPart, ToolCallItem, ToolView, TurnItem } from "@herdr-ade/agent-port";
import { callView, changeViews, commandItemView, imageItemView, outcomeOf } from "./tool-views.ts";

/** What answered a call: the output the model was given, or the item Codex kept once the tool ended. */
export type Answer = {
  callId: string;
  body: readonly TextPart[];
  isError: boolean;
  /** What the call did, as an item tells it; undefined when it is to be read from the call and its output. */
  view: ToolView | undefined;
  /** The output as a text, which the view is read from when no item tells it. */
  told: string;
  /** The call as the item alone tells it, for one the model did not make; undefined for an output, which has none. */
  alone: ToolCallItem | undefined;
  /** The other files a patch changed, each drawn as a call of its own after this one. */
  others: readonly ToolCallItem[];
};

/** What one line adds to the conversation, kept so the line is never read again. */
export type Entry = {
  /** The byte offset the line starts at in the file. */
  start: number;
  at: number | null;
  items: readonly TurnItem[];
  answers: readonly Answer[];
  /** Whether the line ends the agent's turn. */
  ends: boolean;
  /** How many of the person's messages before it, and all after them, the line takes back. */
  takesBack: number;
  /** The permission mode the line tells; undefined when it tells none. */
  mode: { label: string | undefined } | undefined;
};

type Added = Partial<Pick<Entry, "items" | "answers" | "ends" | "takesBack" | "mode">>;
type Read = (payload: Fields, id: string) => Added | undefined;

const IMAGE_ALONE = "[Image]";

const recordOf = (value: unknown): Fields => (isFields(value) ? value : {});
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

/** The input of a call, which Codex writes as a JSON text; empty when it cannot be read. */
function inputOf(written: unknown): Fields {
  if (typeof written !== "string") return {};
  try {
    return recordOf(JSON.parse(written));
  } catch {
    return {};
  }
}

/** The name of a call's tool, with its server's before it for a tool of an MCP server. */
const toolNameOf = ({ name, namespace }: Fields): unknown =>
  isName(name) && isName(namespace) && namespace.startsWith("mcp__") ? `${namespace}__${name}` : name;

const callOf = (id: string, callId: unknown, name: unknown, input: Fields): Added => ({
  items: callItems(id, { callId, name, input }, (call) => callView(call, null)),
});

/** A look at what a command that goes on has printed so far: it asks for nothing and is no step of the agent's. */
const isPoll = (name: unknown, input: Fields): boolean => name === "write_stdin" && !isName(input.chars);

function functionCall(payload: Fields, id: string): Added | undefined {
  const input = inputOf(payload.arguments);
  return isPoll(payload.name, input) ? undefined : callOf(id, payload.call_id, toolNameOf(payload), input);
}

/** The text of an output: a text, or the text blocks of a list. */
function bodyOf(output: unknown): TextPart[] {
  const body: TextPart[] = [];
  if (!Array.isArray(output)) addValue(body, output);
  else for (const block of output) if (isFields(block)) addValue(body, block.text);
  return body;
}

const textOf = (body: readonly TextPart[]): string =>
  body.map((part) => (part.kind === "text" ? part.text : "")).join("");

function callOutput(payload: Fields): Added | undefined {
  const callId = nameOf(payload.call_id);
  if (callId === undefined) return undefined;
  const body = bodyOf(payload.output);
  const told = textOf(body);
  const { exitCode, stopped } = outcomeOf(told);
  const isError = stopped || (exitCode !== null && exitCode !== 0);
  return { answers: [{ callId, body, isError, view: undefined, told, alone: undefined, others: [] }] };
}

const RESPONSES: ReadonlyMap<unknown, Read> = new Map<unknown, Read>([
  ["function_call", functionCall],
  ["custom_tool_call", (payload, id) => callOf(id, payload.call_id, payload.name, { input: payload.input })],
  ["local_shell_call", (payload, id) => callOf(id, payload.call_id, "local_shell", recordOf(payload.action))],
  ["function_call_output", callOutput],
  ["custom_tool_call_output", callOutput],
]);

/** What an item says of the call it ended. */
type Ended = { name: string; input: Fields; body: TextPart[]; isError: boolean; views: readonly ToolView[] };

/** The answer an item gives to the call it names; none for an item with no id. */
function endedCall(id: string, itemId: unknown, { name, input, body, isError, views }: Ended): Added | undefined {
  const [first, ...rest] = views;
  const alone = callItems(id, { callId: itemId, name, input }, () => first ?? OTHER_VIEW)[0];
  if (alone === undefined) return undefined;
  const { callId } = alone;
  const result = { body, isError, images: [] };
  const others = rest.map((view, index) => ({
    ...alone,
    id: `${id}:${index + 1}`,
    callId: `${callId}:${index + 1}`,
    result,
    view,
  }));
  return { answers: [{ callId, body, isError, view: first, told: textOf(body), alone, others }] };
}

const hasFailed = ({ status }: Fields): boolean => status === "failed" || status === "declined";

const printedBy = (...values: readonly unknown[]): TextPart[] => {
  const body: TextPart[] = [];
  for (const value of values) addValue(body, value);
  return body;
};

const commandItem: Read = (item, id) =>
  endedCall(id, item.id, {
    name: "exec_command",
    input: { cmd: listOf(item.command).at(-1) },
    body: printedBy(item.aggregated_output),
    isError: hasFailed(item),
    views: [commandItemView(item)],
  });

/** A patch: a change of each file, or what the patch tool said of one that did not apply. */
function patchOf(id: string, callId: unknown, patch: Fields): Added | undefined {
  const failed = hasFailed(patch) || patch.success === false;
  return endedCall(id, callId, {
    name: "apply_patch",
    input: {},
    body: printedBy(patch.stdout, patch.stderr),
    isError: failed,
    views: failed ? [] : changeViews(patch.changes),
  });
}

function mcpItem(item: Fields, id: string): Added | undefined {
  const [result, error] = [recordOf(item.result), recordOf(item.error)];
  return endedCall(id, item.id, {
    name: `mcp__${nameOf(item.server) ?? ""}__${nameOf(item.tool) ?? ""}`,
    input: recordOf(item.arguments),
    body: [...bodyOf(listOf(result.content)), ...printedBy(error.message)],
    isError: item.status === "failed" || result.isError === true,
    views: [OTHER_VIEW],
  });
}

const webSearch = (id: string, callId: unknown, query: unknown): Added | undefined =>
  endedCall(id, callId, {
    name: "web_search",
    input: { query },
    body: [],
    isError: false,
    views: isName(query) ? [{ kind: "search", pattern: query, detail: null }] : [],
  });

const generatedImage: Read = (item, id) =>
  endedCall(id, item.id, {
    name: "image_generation",
    input: { prompt: item.revised_prompt, path: item.saved_path },
    body: [],
    isError: item.status === "failed",
    views: [OTHER_VIEW],
  });

const imageItem: Read = (item, id) =>
  endedCall(id, item.id, {
    name: "view_image",
    input: { path: item.path },
    body: [],
    isError: false,
    views: [imageItemView(item)],
  });

/** What the person wrote; a message of images alone says so, as their data is not read. */
function personOf(id: string, body: TextPart[], hasImage: boolean): Added {
  if (body.length === 0 && hasImage) addValue(body, IMAGE_ALONE);
  return { items: personItems(id, { body, images: [] }) };
}

function userItem(item: Fields, id: string): Added {
  const content = listOf(item.content);
  const hasImage = content.some((part) => isFields(part) && (part.type === "image" || part.type === "local_image"));
  return personOf(id, bodyOf(content), hasImage);
}

function agentText(id: string, body: TextPart[]): AgentTextItem[] {
  return body.length === 0 ? [] : [{ kind: "agent-text", id, body }];
}

const EXTENSIONS: ReadonlyMap<unknown, Read> = new Map<unknown, Read>([
  ["web.search", (item, id) => webSearch(id, item.id, item.query)],
  ["image_gen.generation", generatedImage],
]);

const ITEMS: ReadonlyMap<unknown, Read> = new Map<unknown, Read>([
  ["UserMessage", userItem],
  ["AgentMessage", (item, id) => ({ items: agentText(id, bodyOf(listOf(item.content))) })],
  ["Plan", (item, id) => ({ items: agentText(id, printedBy(item.text)) })],
  ["CommandExecution", commandItem],
  ["FileChange", (item, id) => patchOf(id, item.id, item)],
  ["McpToolCall", mcpItem],
  ["WebSearch", (item, id) => webSearch(id, item.id, item.query)],
  ["ImageView", imageItem],
  ["ImageGeneration", generatedImage],
  ["Extension", (item, id) => EXTENSIONS.get(item.kind)?.(item, id)],
  ["ContextCompaction", (_item, id) => ({ items: [compactionNotice(id)] })],
]);

function completedItem(payload: Fields, id: string): Added | undefined {
  const item = recordOf(payload.item);
  return ITEMS.get(item.type)?.(item, id);
}

/** The end of a turn, with what stopped it when it failed: the terminal shows the error in the conversation. */
const turnEnded: Read = (payload, id) => ({
  items: agentText(id, printedBy(recordOf(payload.error).message)),
  ends: true,
});

const turnAborted: Read = (payload, id) => ({
  items: payload.reason === "interrupted" ? [interruptedNotice(id)] : [],
  ends: true,
});

/** The mode the terminal shows below its input: planning, or running anything with no question and no sandbox. */
function settings(payload: Fields): Added {
  const applied = recordOf(payload.thread_settings);
  if (recordOf(applied.collaboration_mode).mode === "plan") return { mode: { label: "plan" } };
  const isOpen = applied.approval_policy === "never" && recordOf(applied.permission_profile).type === "disabled";
  return { mode: { label: isOpen ? "full access" : undefined } };
}

const takenBack: Read = ({ num_turns: turns }) =>
  typeof turns === "number" && turns > 0 ? { takesBack: turns } : undefined;

const EVENTS: ReadonlyMap<unknown, Read> = new Map<unknown, Read>([
  ["item_completed", completedItem],
  [
    "user_message",
    (payload, id) =>
      personOf(id, printedBy(payload.message), listOf(payload.images).length + listOf(payload.local_images).length > 0),
  ],
  ["agent_message", (payload, id) => ({ items: agentText(id, printedBy(payload.message)) })],
  ["patch_apply_end", (payload, id) => patchOf(id, payload.call_id, payload)],
  ["web_search_end", (payload, id) => webSearch(id, payload.call_id, payload.query)],
  ["context_compacted", (_payload, id) => ({ items: [compactionNotice(id)] })],
  ["task_complete", turnEnded],
  ["turn_complete", turnEnded],
  ["turn_aborted", turnAborted],
  ["thread_rolled_back", takenBack],
  ["thread_settings_applied", settings],
]);

const LINES: ReadonlyMap<unknown, ReadonlyMap<unknown, Read>> = new Map([
  ["response_item", RESPONSES],
  ["event_msg", EVENTS],
]);

/**
 * What a line adds to the conversation.
 *
 * @param {Fields} record - The line's record.
 * @param {FollowLine} line - The line, whose place in the file names what it adds.
 * @returns {Entry | undefined} What it adds; undefined for a line that adds nothing.
 */
export function entryOf(record: Fields, line: FollowLine): Entry | undefined {
  const payload = recordOf(record.payload);
  const added = LINES.get(record.type)?.get(payload.type)?.(payload, String(line.start));
  if (added === undefined) return undefined;
  const { items = [], answers = [], ends = false, takesBack = 0, mode } = added;
  return { start: line.start, at: timeOf(record.timestamp), items, answers, ends, takesBack, mode };
}
