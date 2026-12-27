// What Gemini CLI is doing, read from its terminal's title. Gemini tells its state to nothing else: the title starts with a
// mark for each (`cli/src/utils/windowTitle.ts` of 0.74.1).

/** The marks a title starts with; two stand for work, the second for a command that has printed nothing for a while. */
const STATES: ReadonlyMap<string, "working" | "idle"> = new Map([
  ["◇", "idle"],
  ["✦", "working"],
  ["⏲", "working"],
]);

/**
 * What Gemini is doing.
 *
 * @param {string} title - Its terminal's title.
 * @returns {"working" | "blocked" | "idle"} Its state. It is blocked, so that nothing is sent to it, while it asks the person
 *   something, and also when the title tells no state: before Gemini drew its screen, or with its setting
 *   `dynamicWindowTitle` off. The Enter of a message sent while Gemini asks for an approval gives that approval.
 */
export const geminiStatusOf = (title: string): "working" | "blocked" | "idle" =>
  STATES.get([...title][0] ?? "") ?? "blocked";
