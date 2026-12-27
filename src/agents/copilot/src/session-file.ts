// Where Copilot CLI keeps a session: `<home>/.copilot/session-state/<id>/events.jsonl`, a folder for each. The reader helper
// reads such a file below the folder `session-state` and refuses any other name; the same names are told here, so that a path
// it would refuse is never asked for. Pure: it runs nothing.

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EVENTS = "events.jsonl";
const CONTROL_CHARACTER = /\p{Cc}/u;

/**
 * @param {string} id - A text.
 * @returns {boolean} Whether it is an id as Copilot gives its sessions.
 */
export const isCopilotSessionId = (id: string): boolean => SESSION_ID.test(id);

/**
 * @param {string} id - The id of a session.
 * @param {string} transcript - A path, of any system.
 * @returns {boolean} Whether the path ends as the file of the session does.
 */
export function isCopilotTranscript(id: string, transcript: string): boolean {
  const [folder, file] = transcript.split(/[\\/]/).slice(-2);
  return isCopilotSessionId(id) && folder === id && file === EVENTS;
}

const isFolder = (name: string): boolean => name !== "" && name !== "." && name !== ".." && !/[\\:]/.test(name);

/**
 * @param {string} transcript - A session file's absolute path.
 * @returns {string | undefined} The folder the reader helper follows the file below; undefined for a file it refuses.
 */
export function copilotSessionRootOf(transcript: string): string | undefined {
  if (!transcript.startsWith("/") || CONTROL_CHARACTER.test(transcript)) return undefined;
  const parts = transcript.split("/").slice(1);
  const root = parts.slice(0, -2);
  if (root.length === 0 || !root.every(isFolder) || !isCopilotTranscript(parts.at(-2) ?? "", transcript))
    return undefined;
  return `/${root.join("/")}`;
}
