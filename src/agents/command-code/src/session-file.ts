// Where Command Code keeps a session: `~/.commandcode/projects/<folder>/<id>.jsonl`, the folder named after the project's path,
// with `<id>.checkpoints.jsonl` and `<id>.meta.json` beside it. The reader helper reads such a file below the folder above its
// own and refuses any other name; the same names are told here, so that a path it would refuse is never asked for. Pure: it
// runs nothing.

const SESSION_FILE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jsonl$/i;
const PROJECT_FOLDER = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;
const CONTROL_CHARACTER = /\p{Cc}/u;

const isFolder = (name: string): boolean => name !== "" && name !== "." && name !== ".." && !/[\\:]/.test(name);

/**
 * @param {string} transcript - A session file's absolute path.
 * @returns {string | undefined} The folder the reader helper follows the file below; undefined for a file it refuses.
 */
export function commandCodeSessionRootOf(transcript: string): string | undefined {
  if (!transcript.startsWith("/") || CONTROL_CHARACTER.test(transcript)) return undefined;
  const parts = transcript.split("/").slice(1);
  const root = parts.slice(0, -2);
  const [folder = "", file = ""] = parts.slice(-2);
  if (root.length === 0 || !root.every(isFolder) || !PROJECT_FOLDER.test(folder)) return undefined;
  return SESSION_FILE.test(file) ? `/${root.join("/")}` : undefined;
}
