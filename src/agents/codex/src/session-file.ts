// Where Codex keeps a session: `<year>/<month>/<day>/rollout-<time>-<id>.jsonl`, the day being the one it began on. A
// session that goes on in another file gives that file an id of its own after the session's, `<id>_<id>`. The reader
// helper reads such a file below the folder above the year and refuses any other name; the same names are told here, so
// that a path it would refuse is never asked for. Pure: it runs nothing.

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const SESSION_FILE = new RegExp(String.raw`^rollout-[\dT-]{19}-(${UUID})(?:_${UUID})?\.jsonl$`, "i");
const SESSION_ID = new RegExp(`^${UUID}$`, "i");
const DAY = /^\d{4}\/\d{2}\/\d{2}$/;
const CONTROL_CHARACTER = /\p{Cc}/u;

/**
 * @param {string} id - A text.
 * @returns {boolean} Whether it is an id as Codex gives its sessions.
 */
export const isCodexSessionId = (id: string): boolean => SESSION_ID.test(id);

/**
 * @param {string} file - The name of a file, without its folder.
 * @returns {string | undefined} The id of the session the name says it holds; undefined for another name.
 */
export function codexSessionIdOf(file: string): string | undefined {
  return SESSION_FILE.exec(file)?.[1];
}

const isFolderName = (name: string): boolean => name !== "" && name !== "." && name !== ".." && !/[\\:]/.test(name);

/**
 * @param {string} transcript - A Codex session file's absolute path.
 * @returns {string | undefined} The folder the reader helper follows the file below; undefined for a file it refuses.
 */
export function codexSessionRootOf(transcript: string): string | undefined {
  if (!transcript.startsWith("/") || CONTROL_CHARACTER.test(transcript)) return undefined;
  const parts = transcript.split("/").slice(1);
  const root = parts.slice(0, -4);
  if (root.length === 0 || !root.every(isFolderName)) return undefined;
  if (!DAY.test(parts.slice(-4, -1).join("/")) || codexSessionIdOf(parts.at(-1) ?? "") === undefined) return undefined;
  return `/${root.join("/")}`;
}
