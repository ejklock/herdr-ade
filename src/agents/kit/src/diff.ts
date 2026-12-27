// The hunks of a change, from what an agent keeps of it: the text of a unified diff, or the replacements its tool was
// asked for.
import type { DiffHunk, DiffLine, DiffOp } from "@herdr-ade/agent-port";
import { diffLines, partOf } from "./content-parts.ts";
import { isFields, type Fields } from "./record-fields.ts";

const DIFF_OPS: ReadonlyMap<string, DiffOp> = new Map([
  [" ", "context"],
  ["+", "add"],
  ["-", "remove"],
]);

const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/** The text a replacement takes out and the text it puts in, as they stand in the input of its tool. */
export type Replacement = { before: unknown; after: unknown };

/**
 * What a line of a diff does, by the mark it starts with.
 *
 * @param {string} line - A line of a diff, with its mark.
 * @returns {DiffOp | undefined} The operation; undefined for a line with none of the three marks, as the one that says
 *   the file ends with no line break.
 */
export const diffOpOf = (line: string): DiffOp | undefined => DIFF_OPS.get(line.slice(0, 1));

/**
 * How many lines of some hunks have an operation.
 *
 * @param {readonly DiffHunk[]} hunks - The hunks.
 * @param {DiffOp} op - The operation counted.
 * @returns {number} The number of lines.
 */
export function countLines(hunks: readonly DiffHunk[], op: DiffOp): number {
  let count = 0;
  for (const hunk of hunks) for (const line of hunk.lines) if (line.op === op) count += 1;
  return count;
}

/**
 * The hunks of a unified diff. What comes before the first hunk is the diff's own header.
 *
 * @param {string} patch - The text of the diff, of one file.
 * @returns {DiffHunk[] | undefined} The hunks with their line numbers; undefined when the text holds none.
 */
export function unifiedHunks(patch: string): DiffHunk[] | undefined {
  const hunks: { oldStart: number; newStart: number; lines: DiffLine[] }[] = [];
  for (const line of patch.split("\n")) {
    const header = HUNK_HEADER.exec(line);
    if (header !== null) {
      hunks.push({ oldStart: Number(header[1]), newStart: Number(header[2]), lines: [] });
      continue;
    }
    const op = diffOpOf(line);
    if (op !== undefined) hunks.at(-1)?.lines.push({ op, text: { kind: "text", text: line.slice(1) } });
  }
  return hunks.length > 0 ? hunks : undefined;
}

/** One replacement as a hunk of no known place: the old text's lines removed, then the new text's added. */
function replacementHunk({ before, after }: Replacement): DiffHunk | undefined {
  const [removed, added] = [partOf(before), partOf(after)];
  if (removed === undefined || added === undefined) return undefined;
  return { oldStart: null, newStart: null, lines: [...diffLines("remove", removed), ...diffLines("add", added)] };
}

/**
 * The replacements an edit asked for, as hunks.
 *
 * @param {readonly unknown[]} edits - The edits, as they stand in the input of the tool.
 * @param {(edit: Fields) => Replacement} replacementOf - Names the two texts of an edit in the shape of its agent.
 * @returns {DiffHunk[] | undefined} A hunk per edit; undefined when one of them lacks a text.
 */
export function replacementHunks(
  edits: readonly unknown[],
  replacementOf: (edit: Fields) => Replacement,
): DiffHunk[] | undefined {
  const hunks = edits.map((edit) => (isFields(edit) ? replacementHunk(replacementOf(edit)) : undefined));
  return hunks.every((hunk) => hunk !== undefined) ? hunks : undefined;
}
