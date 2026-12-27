// Where Pi keeps a session: `<folder>/<time>_<id>.jsonl`, the folder named after the project's path. The reader helper
// reads such a file below the folder above its own and refuses any other name; the same names are told here, so that a
// path it would refuse is never asked for. Pure: it runs nothing.

const SESSION_FILE = /^(?:[0-9A-Za-z-]+_)?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i;
const PLAIN_FOLDER = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;
const CONTROL_CHARACTER = /\p{Cc}/u;

/**
 * @param {string} file - The name of a file, without its folder.
 * @returns {string | undefined} The id of the session the name says it holds; undefined for another name.
 */
export function piSessionIdOf(file: string): string | undefined {
  return SESSION_FILE.exec(file)?.[1];
}

const isFolderName = (name: string): boolean => name !== "" && name !== "." && name !== ".." && !/[\\:]/.test(name);

/**
 * @param {string} transcript - A Pi session file's absolute path.
 * @returns {string | undefined} The folder the reader helper follows the file below; undefined for a file it refuses.
 */
export function piSessionRootOf(transcript: string): string | undefined {
  if (!transcript.startsWith("/") || CONTROL_CHARACTER.test(transcript)) return undefined;
  const parts = transcript.split("/").slice(1);
  const [folder = "", file = ""] = parts.slice(-2);
  if (parts.length < 3 || !parts.slice(0, -1).every(isFolderName) || piSessionIdOf(file) === undefined)
    return undefined;
  // The helper takes a folder of any name only for a file named with its time, the form Pi alone writes.
  if (!file.includes("_") && !PLAIN_FOLDER.test(folder)) return undefined;
  return `/${parts.slice(0, -2).join("/")}`;
}
