// Where Antigravity CLI keeps a conversation: `<app>/brain/<id>/.system_generated/logs/transcript_full.jsonl`. The reader
// helper reads such a file below the folder `brain` and refuses any other name; the same names are told here, so that a path
// it would refuse is never asked for. Pure: it runs nothing.

const CONVERSATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** What stands below the folder named after the conversation. */
const BELOW = [".system_generated", "logs", "transcript_full.jsonl"];
const CONTROL_CHARACTER = /\p{Cc}/u;

/**
 * @param {string} id - A text.
 * @returns {boolean} Whether it is an id as Antigravity gives its conversations.
 */
export const isAntigravityConversationId = (id: string): boolean => CONVERSATION_ID.test(id);

/**
 * @param {string} id - The id of a conversation.
 * @param {string} transcript - A path, of any system.
 * @returns {boolean} Whether the path ends as the file of the conversation does.
 */
export function isAntigravityTranscript(id: string, transcript: string): boolean {
  const ending = transcript.split(/[\\/]/).slice(-BELOW.length - 1);
  return isAntigravityConversationId(id) && ending.join("/") === [id, ...BELOW].join("/");
}

const isFolder = (name: string): boolean => name !== "" && name !== "." && name !== ".." && !/[\\:]/.test(name);

/**
 * @param {string} transcript - A conversation file's absolute path.
 * @returns {string | undefined} The folder the reader helper follows the file below; undefined for a file it refuses.
 */
export function antigravityBrainOf(transcript: string): string | undefined {
  if (!transcript.startsWith("/") || CONTROL_CHARACTER.test(transcript)) return undefined;
  const parts = transcript.split("/").slice(1);
  const [brain, id = ""] = [parts.slice(0, -BELOW.length - 1), parts.at(-BELOW.length - 1)];
  if (brain.length === 0 || !brain.every(isFolder)) return undefined;
  return isAntigravityTranscript(id, transcript) ? `/${brain.join("/")}` : undefined;
}
