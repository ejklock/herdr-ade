// Where Kimi Code keeps a session: `<home>/.kimi-code/sessions/<folder of the project>/session_<uuid>/agents/main/wire.jsonl`,
// with a file of the same name for each sub-agent beside `main`. The reader helper reads such a file below the folder
// `sessions` and refuses any other name; the same names are told here, so that a path it would refuse is never asked for.
// Pure: it runs nothing.

const SESSION_ID = /^session_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FILE_IN_SESSION = ["agents", "main", "wire.jsonl"];
const CONTROL_CHARACTER = /\p{Cc}/u;

/**
 * @param {string} id - A text.
 * @returns {boolean} Whether it is an id as Kimi gives its sessions.
 */
export const isKimiSessionId = (id: string): boolean => SESSION_ID.test(id);

/**
 * @param {string} id - The id of a session.
 * @param {string} transcript - A path, of any system.
 * @returns {boolean} Whether the path ends as the file of the session does.
 */
export function isKimiTranscript(id: string, transcript: string): boolean {
  const [session, ...file] = transcript.split(/[\\/]/).slice(-4);
  return isKimiSessionId(id) && session === id && file.join("/") === FILE_IN_SESSION.join("/");
}

const isFolder = (name: string): boolean => name !== "" && name !== "." && name !== ".." && !/[\\:]/.test(name);

/**
 * @param {string} transcript - A session file's absolute path.
 * @returns {string | undefined} The folder the reader helper follows the file below; undefined for a file it refuses.
 */
export function kimiSessionRootOf(transcript: string): string | undefined {
  if (!transcript.startsWith("/") || CONTROL_CHARACTER.test(transcript)) return undefined;
  const parts = transcript.split("/").slice(1);
  const root = parts.slice(0, -5);
  if (root.length === 0 || !parts.slice(0, -4).every(isFolder)) return undefined;
  return isKimiTranscript(parts.at(-4) ?? "", transcript) ? `/${root.join("/")}` : undefined;
}
