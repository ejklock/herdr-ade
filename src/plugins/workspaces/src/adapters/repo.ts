// Asks git which repository a folder is in, and where a terminal works and on which branch, for the header.
import { runHost } from "#adapters/host.ts";
import { machineOf } from "#kernel/rows.ts";
import type { LookAtRepoCommand, LookAtTerminalCommand, RepoLooked, TerminalLooked } from "#ui/chrome/index.ts";

/** How long git may take, in milliseconds: a machine that does not answer must not hold the look for ever. */
const LOOK_TIMEOUT_MS = 10_000;

/**
 * The folder a terminal works in now, that of its foreground program. Rejects when the core cannot be asked or answers no JSON.
 *
 * @param {string} terminal - The terminal's address.
 * @returns {Promise<string | undefined>} The folder; undefined when the core does not say.
 */
export async function folderOfTerminal(terminal: string): Promise<string | undefined> {
  const { code, stdout } = await runHost({ verb: "hc", args: ["get", terminal, "--json"] });
  if (code !== 0) return undefined;
  const told = JSON.parse(stdout) as { foreground?: { cwd?: unknown } | null } | null;
  const folder = told?.foreground?.cwd;
  return typeof folder === "string" && folder !== "" ? folder : undefined;
}

/**
 * Looks at a folder, or at the one a terminal works in: worktrees of one repository share its git folder.
 *
 * @param {LookAtRepoCommand} command - The folder or the terminal, and its machine.
 * @returns {Promise<RepoLooked>} The repository as `JSON.stringify([machine, git folder])`; null when git says the folder is in none or gives no whole path, undefined when it could not be asked.
 */
export async function lookAtRepoAdapter(command: LookAtRepoCommand): Promise<RepoLooked> {
  const { key, on } = command;
  const looked = (repo: string | null | undefined): RepoLooked => ({ type: "repoLooked", key, repo });
  try {
    const folder = "folder" in command ? command.folder : await folderOfTerminal(command.terminal);
    if (folder === undefined) return looked(undefined);
    const { code, stdout, stderr } = await runHost({
      verb: "exec",
      command: "git",
      args: ["rev-parse", "--path-format=absolute", "--git-common-dir"],
      options: { cwd: folder, on, timeout: LOOK_TIMEOUT_MS },
    });
    // A git older than 2.31 knows no --path-format: it repeats the option and answers a path that every checkout may share.
    const at = stdout.trim();
    if (code === 0) return looked(/^\/.*$/.test(at) ? JSON.stringify([on, at]) : null);
    return looked(/not a git repository/i.test(stderr) ? null : undefined);
  } catch {
    return looked(undefined);
  }
}

/**
 * Looks at where a terminal works, and asks git for the branch there. The branch alone is asked for: a whole status reads every file of
 * the repository.
 *
 * @param {LookAtTerminalCommand} command - The terminal.
 * @returns {Promise<TerminalLooked>} The folder and its branch, null for a folder in no repository or with no branch checked out; no place when it could not be asked.
 */
export async function lookAtTerminalAdapter({ terminal }: LookAtTerminalCommand): Promise<TerminalLooked> {
  const looked = (place?: TerminalLooked["place"]): TerminalLooked => ({ type: "terminalLooked", terminal, place });
  try {
    const folder = await folderOfTerminal(terminal);
    if (folder === undefined) return looked();
    const { code, stdout, stderr } = await runHost({
      verb: "exec",
      command: "git",
      args: ["symbolic-ref", "--short", "--quiet", "HEAD"],
      options: { cwd: folder, on: machineOf(terminal), timeout: LOOK_TIMEOUT_MS },
    });
    if (code === 0) return looked({ folder, branch: stdout.trim() || null });
    // Git exits with 1, and says nothing, when HEAD is at a commit and not at a branch.
    const none = (code === 1 && stderr.trim() === "") || /not a git repository/i.test(stderr);
    return looked(none ? { folder, branch: null } : undefined);
  } catch {
    return looked();
  }
}
