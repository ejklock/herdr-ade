// Where Gemini CLI keeps a conversation: `<home>/.gemini/tmp/<folder's name>/chats/session-<minute>-<start of the id>.jsonl`,
// with a number before the start of the id when the name was taken. The reader helper reads such a file below the folder
// `tmp` and refuses any other name; the same names are told here, so that a path it would refuse is never asked for. Pure: it
// runs nothing.

const SESSION_FILE = /^session-[\dT-]{16}-(?:\d+-)?([\w-]{1,64})\.jsonl$/;
/** A UUID as Gemini gives it, the name a person chose with `--session-id`, or the start of one where no more is known. */
const SESSION_ID = /^[\w-]{1,64}$/;
/** How much of an id stands in the name of its file. */
const ID_START = 8;
const FOLDER_NAME = /^[\w-][\w.-]*$/;
const CONTROL_CHARACTER = /\p{Cc}/u;

/**
 * @param {string} id - A text.
 * @returns {boolean} Whether it can be the id of one of Gemini's conversations.
 */
export const isGeminiSessionId = (id: string): boolean => SESSION_ID.test(id);

/**
 * @param {string} id - The id of a conversation.
 * @param {string} file - The name of a file, without its folder.
 * @returns {boolean} Whether the name is one Gemini gives the conversation's file.
 */
export const geminiFileHolds = (id: string, file: string): boolean =>
  isGeminiSessionId(id) && SESSION_FILE.exec(file)?.[1] === id.slice(0, ID_START);

const isFolder = (name: string): boolean => name !== "" && name !== "." && name !== ".." && !/[\\:]/.test(name);

/**
 * @param {string} transcript - A conversation file's absolute path.
 * @returns {string | undefined} The folder the reader helper follows the file below; undefined for a file it refuses.
 */
export function geminiSessionRootOf(transcript: string): string | undefined {
  if (!transcript.startsWith("/") || CONTROL_CHARACTER.test(transcript)) return undefined;
  const parts = transcript.split("/").slice(1);
  const [root, [folder = "", chats, file = ""]] = [parts.slice(0, -3), parts.slice(-3)];
  if (root.length === 0 || !root.every(isFolder)) return undefined;
  if (!FOLDER_NAME.test(folder) || chats !== "chats" || !SESSION_FILE.test(file)) return undefined;
  return `/${root.join("/")}`;
}
