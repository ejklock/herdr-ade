/** The foreground process group's leader of a Herdr terminal, as `hc get --json` describes it. */
export type Foreground = { pid: number; name: string; argv: readonly string[]; cwd?: string | null } | null;
