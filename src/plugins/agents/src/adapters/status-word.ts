// The status word of a terminal's agent: what it reports to Herdr or, for an agent that reports none, what its terminal's
// title tells. It stands apart from the registry, as the views that read it must not carry the harnesses' whole adapters.
import { geminiStatusOf } from "@herdr-ade/agent-gemini/status";
import { GEMINI_KEY } from "./chat-programs.ts";
import { programOf, type Status } from "#chat-view/state.ts";

/** How the title of a program's terminal tells its status, by the program's key, for the programs that report none. */
const TITLED: ReadonlyMap<string, (title: string) => Status> = new Map([[GEMINI_KEY, geminiStatusOf]]);

/**
 * @param {Readonly<Record<string, unknown>>} row - A terminal as Herdr's list has it.
 * @returns {unknown} The word its agent reported; one told from the title for an agent that reports none; else the list's own
 *   value.
 */
export function statusWordOf({ status, program, title }: Readonly<Record<string, unknown>>): unknown {
  if (typeof status === "string" && status !== "") return status;
  const told = TITLED.get(programOf({ address: "", program })?.key ?? "");
  return told === undefined ? status : told(typeof title === "string" ? title : "");
}
