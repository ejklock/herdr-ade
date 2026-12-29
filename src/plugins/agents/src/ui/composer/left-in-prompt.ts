// Whether a message that `hc send` typed in the agent's prompt still stands there. Claude Code 2.1.358 draws
// `[Image #1]` in place of a picture's path, before the message's words and after a draft that stood there, and
// `[Pasted text #2 +11 lines]` in place of a text of 12 lines, or `[Pasted text #3]` for one long line; three short
// lines stay as they are.
import { isImage } from "./attachments.ts";

/** A message as it was sent: the draft that stood in the prompt before it, its text with the paths of its files, and those paths. */
export type SentMessage = { before: string; message: string; paths: readonly string[] };

/** `whole` when the prompt holds the message and nothing else but the draft before it, `mixed` when it holds the message's picture with something else, else `no`. */
export type Standing = "whole" | "mixed" | "no";

const IMAGE_TOKEN = /\[Image #\d+\]/g;
const TEXT_TOKEN = /\[Pasted text #\d+(?: \+(\d+) lines?)?\]/g;
const WORD = /\S+/g;

const isPicturePath = (word: string): boolean => word.includes("/") && isImage(word);
/** The text without the pictures' paths: the ones attached, which may hold spaces, then the ones typed. */
const withoutPictures = (text: string, paths: readonly string[]): string =>
  paths
    .filter(isImage)
    .reduce((rest, path) => rest.replaceAll(path, ""), text)
    .replace(WORD, (word) => (isPicturePath(word) ? "" : word));
/** The text with no token, no picture's path and no white space, as a prompt wraps its lines anywhere. */
const words = (text: string, paths: readonly string[]): string =>
  withoutPictures(text, paths).replace(IMAGE_TOKEN, "").replace(TEXT_TOKEN, "").replace(/\s+/g, "");
const count = (text: string, token: RegExp): number => text.match(token)?.length ?? 0;

/**
 * Whether a message carries a picture, attached or by a path typed in its text.
 *
 * @param {SentMessage} sent - The message.
 * @returns {boolean} Whether the agent takes in a picture for it.
 */
export const hasPicture = ({ message, paths }: SentMessage): boolean =>
  paths.some(isImage) || (message.match(WORD) ?? []).some(isPicturePath);

/** Whether the prompt's last text token stands for the message's words, told by how many line breaks both say. */
function collapsed(prompt: string, { before, message, paths }: SentMessage): boolean {
  if (count(prompt, TEXT_TOKEN) !== count(before, TEXT_TOKEN) + 1) return false;
  const breaks = withoutPictures(message, paths).trim().split("\n").length - 1;
  return Number([...prompt.matchAll(TEXT_TOKEN)].at(-1)?.[1] ?? 0) === breaks;
}

/**
 * How the message stands in the prompt.
 *
 * @param {string} prompt - The draft the prompt holds.
 * @param {SentMessage} sent - The message.
 * @returns {Standing} `whole` is the only one after which Enter submits the message and no words of a person's own.
 */
export function standingIn(prompt: string, sent: SentMessage): Standing {
  const newPicture = count(prompt, IMAGE_TOKEN) > count(sent.before, IMAGE_TOKEN);
  const said = words(sent.message, sent.paths);
  const stands = words(prompt, sent.paths);
  const before = words(sent.before, sent.paths);
  const isWhole =
    said === ""
      ? newPicture && stands === before
      : stands === before + said || (stands === before && collapsed(prompt, sent));
  if (isWhole) return "whole";
  return newPicture && hasPicture(sent) ? "mixed" : "no";
}
