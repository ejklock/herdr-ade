// Where Grok keeps a session: `<home>/.grok/sessions/<folder it works in>/<id>/updates.jsonl`, a folder for each. The reader
// helper reads such a file below the folder `sessions` and refuses any other name; the same names are told here, so that a
// path it would refuse is never asked for. Pure: it runs nothing.

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UPDATES = "updates.jsonl";
const CONTROL_CHARACTER = /\p{Cc}/u;

/**
 * @param {string} id - A text.
 * @returns {boolean} Whether it is an id as Grok gives its sessions.
 */
export const isGrokSessionId = (id: string): boolean => SESSION_ID.test(id);

/**
 * @param {string} id - The id of a session.
 * @param {string} transcript - A path, of any system.
 * @returns {boolean} Whether the path ends as the file of the session does.
 */
export function isGrokTranscript(id: string, transcript: string): boolean {
  const [folder, file] = transcript.split(/[\\/]/).slice(-2);
  return isGrokSessionId(id) && folder === id && file === UPDATES;
}

const isFolder = (name: string): boolean => name !== "" && name !== "." && name !== ".." && !/[\\:]/.test(name);

/**
 * @param {string} transcript - A session file's absolute path.
 * @returns {string | undefined} The folder the reader helper follows the file below; undefined for a file it refuses.
 */
export function grokSessionRootOf(transcript: string): string | undefined {
  if (!transcript.startsWith("/") || CONTROL_CHARACTER.test(transcript)) return undefined;
  const parts = transcript.split("/").slice(1);
  const root = parts.slice(0, -3);
  if (root.length === 0 || !parts.slice(0, -2).every(isFolder)) return undefined;
  return isGrokTranscript(parts.at(-2) ?? "", transcript) ? `/${root.join("/")}` : undefined;
}
