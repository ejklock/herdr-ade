// How an OpenCode terminal is bound to its session. OpenCode tells no program which session a terminal is in; it names the
// session on screen in the terminal's title, so the helper looks for the sessions that title is the name of and answers one
// only when it is the only one in the whole database.
import {
  CANT_TELL_KEPT_MS,
  isAbsoluteOn,
  SESSION_KEPT_MS,
  temporary,
  type Answer,
  type BindHarness,
  type Binding,
} from "./bind.ts";
import type { ChoiceHarness } from "./choice.ts";
import type { MachineSystem } from "@herdr-ade/agent-port";

const SESSION_ID = /^ses_[0-9A-Za-z_-]{1,124}$/;
const SESSION_WORD = "session ";

type Untold = Pick<Extract<Binding, { kind: "cant-tell" }>, "reason" | "mayBeEmpty">;

const NO_TITLE = "Herdr does not say the title of the terminal, which is where OpenCode names its conversation";

/** What each word of the helper's answer says when it names no session, and how long that is kept. */
const UNTOLD: ReadonlyMap<string, { untold: Untold; keptForMs: number }> = new Map(
  (
    [
      [
        "none",
        { reason: "OpenCode names its conversation a moment after the first message", mayBeEmpty: true },
        CANT_TELL_KEPT_MS,
      ],
      ["several", { reason: "more than one OpenCode conversation has the title this one shows" }, CANT_TELL_KEPT_MS],
      ["can't tell", { reason: "no OpenCode conversation has the title the terminal shows" }, CANT_TELL_KEPT_MS],
      [
        "unknown schema",
        { reason: "this version of OpenCode keeps its conversations in a way the chat can't read yet" },
        SESSION_KEPT_MS,
      ],
    ] as const
  ).map(([word, untold, keptForMs]) => [word, { untold, keptForMs }]),
);

/**
 * The binding the helper's `opencode-session` answer states: the word and, below it, the database's path, which is left
 * out where there is none. The database is where a person chooses a conversation from when the word names none.
 */
function answerOf(stdout: string, system: MachineSystem | undefined): Answer {
  const [said = "", database, ...rest] = stdout.replace(/\n$/, "").split("\n");
  const untold = UNTOLD.get(said);
  const store = database !== undefined && isAbsoluteOn(database, system) ? database : undefined;
  if (untold !== undefined) {
    const binding: Binding = { kind: "cant-tell", ...untold.untold, ...(store === undefined ? {} : { store }) };
    return { binding, keptForMs: untold.keptForMs };
  }
  const sessionId = said.startsWith(SESSION_WORD) ? said.slice(SESSION_WORD.length) : "";
  if (!SESSION_ID.test(sessionId) || store === undefined || rest.length > 0)
    return temporary("the helper's answer was not a session id and the path of its database");
  return {
    binding: { kind: "bound", agent: "opencode", sessionId, transcript: store },
    keptForMs: SESSION_KEPT_MS,
  };
}

/** OpenCode's terminals, told from the title OpenCode gives them. The foreground is not checked: Herdr named the program. */
export const OPENCODE_BIND: BindHarness = {
  refuses: ({ title = "" }) => (title === "" ? NO_TITLE : undefined),
  asks: ({ title = "" }, pid) => ["opencode-session", String(pid), title],
  answer: answerOf,
};

/** The sessions of a folder in OpenCode's database, for a person to choose from. */
export const OPENCODE_CHOICE: ChoiceHarness = {
  agent: "opencode",
  asks: (database, folder, most) => ["opencode-sessions", database, folder, String(most)],
  isSession: (id) => SESSION_ID.test(id),
};
