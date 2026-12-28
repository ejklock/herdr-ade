// Cuts an agent's answer around its fences, for each block of code to be drawn with what Herdr's Markdown text has no
// place for: a shell's black block, a button that copies it. The text between them stays Markdown, so a fence opens and
// closes here by the rules it does there (CommonMark's). Pure: it imports no Herdr and no kit.

/**
 * A part of the agent's Markdown: text drawn as Markdown; a fence, drawn as Markdown too (`text`, which names no language)
 * under the language it names, "" for none, with its code apart; or a shell fence's code drawn in the black block.
 */
export type MarkdownPart =
  | { kind: "markdown"; text: string }
  | { kind: "code"; text: string; language: string; code: string }
  | { kind: "shell"; code: string; console: boolean };

/** Where a line's text starts: its place in the line, and its column, which a tab takes to the next multiple of four. */
type Start = { at: number; column: number };

/** What a line further in than this, from the edge of what holds it, is: code, where no list and no fence starts. */
const DEEPEST = 3;

function textStart(line: string, { at, column }: Start): Start {
  for (; line[at] === " " || line[at] === "\t"; at += 1) column += line[at] === "\t" ? 4 - (column % 4) : 1;
  return { at, column };
}

/** The column the text of the innermost list item starts at; the left edge outside a list. */
const edgeOf = (items: readonly number[]): number => items.at(-1) ?? 0;

const ITEM_MARK = /(?:[-+*]|\d{1,9}[.)])(?=[ \t]|$)/y;

/**
 * The list items a line that holds something is in, each by the column its text starts at: those open before it that the
 * line is far enough in for, then the ones it starts. `start` is where its text starts after their marks.
 */
function itemsOf(line: string, open: readonly number[]): { items: number[]; start: Start } {
  let start = textStart(line, { at: 0, column: 0 });
  const items = open.filter((edge) => edge <= start.column);
  while (start.column - edgeOf(items) <= DEEPEST) {
    ITEM_MARK.lastIndex = start.at;
    const mark = ITEM_MARK.exec(line)?.[0];
    if (mark === undefined) break;
    const after = { at: start.at + mark.length, column: start.column + mark.length };
    start = textStart(line, after);
    const coded = start.at === line.length || start.column - after.column > DEEPEST + 1;
    items.push(coded ? after.column + 1 : start.column);
  }
  return { items, start };
}

const SHELL_LANGUAGES = new Set(["sh", "bash", "shell", "zsh", "console"]);
const FENCE_OPEN = /^(?:(`{3,})([^`]*)|(~{3,})(.*))$/;
const FENCE_CLOSE = /^(`{3,}|~{3,})[ \t]*$/;

/**
 * An open fence: its marker, the column of the edge it stands from, and its own code when it is a part of its own, which
 * one in a list's item is not.
 */
type OpenFence = { marker: string; edge: number; own: OwnFence | undefined };

/** A fence that is a part of its own: how many blanks in it was written, the language it names, and its code's lines. */
type OwnFence = { inset: number; language: string; lines: string[] };

/** The fence a line opens where its text starts, outside a list when `edge` is the left one. */
function opens(line: string, { at, column }: Start, edge: number): OpenFence | undefined {
  const open = column - edge > DEEPEST ? null : FENCE_OPEN.exec(line.slice(at));
  if (open === null) return undefined;
  const language = (open[2] ?? open[4] ?? "").trim().split(/\s+/)[0] ?? "";
  const own = edge === 0 ? { inset: column, language, lines: [] } : undefined;
  return { marker: open[1] ?? open[3] ?? "", edge, own };
}

/** Whether a line closes a fence: the marker's character, at least as many, and nothing after. */
function closes(line: string, { at, column }: Start, { marker, edge }: OpenFence): boolean {
  const close = column - edge > DEEPEST ? undefined : FENCE_CLOSE.exec(line.slice(at))?.[1];
  return close !== undefined && close[0] === marker[0] && close.length >= marker.length;
}

/** A line of a fence's code without the blanks the fence was written in by, as many of them as it has. */
function outdented(line: string, inset: number): string {
  let at = 0;
  while (at < inset && line[at] === " ") at += 1;
  return line.slice(at);
}

/**
 * A fence's part, with its closing line when it was closed. A shell fence's is a console part when the fence is a console
 * fence or one of its lines starts with a `$ ` prompt.
 */
function fencePart(marker: string, { language, lines }: OwnFence, closed: boolean): MarkdownPart {
  const code = lines.join("\n");
  const name = language.toLowerCase();
  if (SHELL_LANGUAGES.has(name))
    return { kind: "shell", code, console: name === "console" || lines.some((line) => line.startsWith("$ ")) };
  return { kind: "code", text: [marker, ...lines, ...(closed ? [marker] : [])].join("\n"), language, code };
}

/**
 * The splitter's place: the parts so far, the Markdown lines not yet a part, the list items the last line was in, the
 * fence open now, and the lines that name a link's address, each under its Markdown part's place.
 */
type Scan = {
  parts: MarkdownPart[];
  text: string[];
  items: readonly number[];
  fence: OpenFence | undefined;
  addresses: { part: number; line: string }[];
};

/** Ends the Markdown part so far, which is dropped when it is only blank. */
function flushMarkdown(scan: Scan): void {
  const joined = scan.text.join("\n");
  if (joined.trim() !== "") scan.parts.push({ kind: "markdown", text: joined });
  scan.text = [];
}

/** A line that names the address of the links written `[label]`, as `[label]: address "title"`; not a footnote's. */
const ADDRESS =
  /^ {0,3}\[(?!\^|\s*\])[^[\]\\]+\]:[ \t]*(?:<[^<>]*>|(?:[^\s()<]|\([^\s()]*\))+)(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^()]*\)))?[ \t]*$/;

/** A line outside a fence: Markdown, or the opening of a fence, which ends the Markdown part when it is one of its own. */
function readOutsideFence(scan: Scan, line: string): void {
  const { items, start } = itemsOf(line, scan.items);
  scan.items = items;
  scan.fence = opens(line, start, edgeOf(items));
  if (scan.fence?.own !== undefined) return flushMarkdown(scan);
  scan.text.push(line);
  if (ADDRESS.test(line)) scan.addresses.push({ part: scan.parts.length, line });
}

/** A line inside a fence: its code, or its closing line, which makes the fence a part of its own when it is one. */
function readInsideFence(scan: Scan, fence: OpenFence, line: string, start: Start): void {
  const closing = closes(line, start, fence);
  if (closing) scan.fence = undefined;
  if (fence.own === undefined) scan.text.push(line);
  else if (closing) scan.parts.push(fencePart(fence.marker, fence.own, true));
  else fence.own.lines.push(outdented(line, fence.own.inset));
}

/** One more line of the answer. One that is short of the list item a fence is in ends the item, and the fence with it. */
function readLine(scan: Scan, line: string): void {
  const start = textStart(line, { at: 0, column: 0 });
  const blank = start.at === line.length;
  if (scan.fence !== undefined && (blank || start.column >= scan.fence.edge))
    readInsideFence(scan, scan.fence, line, start);
  else if (blank) scan.text.push(line);
  else readOutsideFence(scan, line);
}

/** The parts, each text with the addresses its links may name in another: a text is read as Markdown by itself. */
const withAddresses = ({ parts, addresses }: Scan): MarkdownPart[] =>
  parts.map((part, index) => {
    if (part.kind !== "markdown") return part;
    const others = addresses.filter((address) => address.part !== index).map(({ line }) => line);
    return others.length === 0 ? part : { ...part, text: [part.text, "", ...others].join("\n") };
  });

/**
 * The agent's Markdown cut around its fences: each becomes a part of its own, a shell part when its info string starts
 * with sh, bash, shell, zsh or console, read as a console fence when it is one or a line starts with a `$ ` prompt; the
 * text around it stays Markdown. A fence inside another, in a list's item or in a quote stays in the text it is in, which
 * would fall apart without it. A fence that never closes runs to the end.
 *
 * @param {string} markdown - The agent's text.
 * @returns {MarkdownPart[]} Its parts in order; no Markdown part that is only blank.
 */
export function answerParts(markdown: string): MarkdownPart[] {
  const scan: Scan = { parts: [], text: [], items: [], fence: undefined, addresses: [] };
  // What follows the last line end is a line only when it holds something.
  for (const line of markdown.replace(/\r?\n$/, "").split(/\r?\n/)) readLine(scan, line);
  if (scan.fence?.own !== undefined) scan.parts.push(fencePart(scan.fence.marker, scan.fence.own, false));
  flushMarkdown(scan);
  return withAddresses(scan);
}
