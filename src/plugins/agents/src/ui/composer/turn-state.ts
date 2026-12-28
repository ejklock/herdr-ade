// Whether the program of a terminal is in a turn at this moment, out of what `hc get --json` says of the terminal.

/** The states of a program in a turn: at work, or waiting for the person in it. */
const IN_TURN = new Set<unknown>(["working", "blocked"]);

const fieldOf = (value: unknown, name: string): unknown =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>)[name] : undefined;

/**
 * @param {string} stdout - What `hc get --json` printed.
 * @returns {boolean | undefined} Whether the terminal's program is in a turn, not so for one that tells no status; undefined
 *   when the answer is not a terminal.
 */
export function isInTurn(stdout: string): boolean | undefined {
  try {
    const status = fieldOf(JSON.parse(stdout), "status");
    return status === undefined ? undefined : IN_TURN.has(fieldOf(status, "state"));
  } catch {
    return undefined;
  }
}
