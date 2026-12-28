// What a person said, out of what Hermes writes in their name: a message sent while it works stands between two marks for the
// model, and a command that is a skill has the whole skill put in its place. Texts are those of 1.1.2.
const STEERED = /^\[OUT-OF-BAND USER MESSAGE[^\n]*\]\n([\s\S]*?)\n?\[\/OUT-OF-BAND USER MESSAGE\]\s*$/;
const SKILL = /^\[IMPORTANT: The user has invoked the "([^"]+)"/;
/** What stands before and after the words the person gave with a skill, and with several of them. */
const WITH_SKILL = [
  "The user has provided the following instruction alongside the skill invocation: ",
  "\n\n[Runtime note:",
];
const WITH_SKILLS = ["\nUser instruction: ", "\n\n[Loaded as part of the "];

function between(text: string, from: number, [before = "", after = ""]: readonly string[]): string {
  if (from < 0) return "";
  const rest = text.slice(from + before.length);
  const end = rest.indexOf(after);
  return (end < 0 ? rest : rest.slice(0, end)).trim();
}

/** The command that named the skills, as the person typed it. */
function skillCommand(text: string, name: string): string {
  // The words come after the skill, which may quote what stands before them; with several, before all of them.
  const alone = between(text, text.lastIndexOf(WITH_SKILL[0] ?? ""), WITH_SKILL);
  const words = alone === "" ? between(text, text.indexOf(WITH_SKILLS[0] ?? ""), WITH_SKILLS) : alone;
  return `${name.startsWith("/") ? "" : "/"}${name} ${words}`.trimEnd();
}

/**
 * @param {string} text - A message in the person's name, as Hermes keeps it.
 * @returns {string} What the person typed.
 */
export function typedIn(text: string): string {
  const steered = STEERED.exec(text)?.[1];
  if (steered !== undefined) return steered;
  const skill = SKILL.exec(text)?.[1];
  return skill === undefined ? text : skillCommand(text, skill);
}
