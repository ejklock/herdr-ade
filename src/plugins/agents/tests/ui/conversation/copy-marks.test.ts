// The copy buttons of the conversation: each command, output, result, error, program, change and block of code has one in
// both looks, which copies all of it, also what the conversation cuts, and says it did.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { elementTree, type ElementNode } from "@herdr-ade/view-program/testing";
import type { DiffHunk, EditView, TextPart, ToolCallItem, ToolView, Turn, TurnItem } from "@herdr-ade/agent-port";
import { Palette } from "@herdr-ade/look";
import { ConversationRows, Disclosure, type TurnRows } from "#chat-view/rows.ts";
import type { ConversationLook } from "#kernel/options.ts";
import type { DrawEnv } from "#ui/conversation/view/draw.ts";

// Loaded once the stand-ins for the kit are registered, which a static import would come before.
const { drawTurn } = await import("#ui/conversation/view/draw.ts");

const LOOKS: readonly ConversationLook[] = ["terminal", "cards"];
const PALETTE = new Palette({ foreground: "#e6e6e6", background: "#101010", muted: "#8a8a8a" });

const part = (text: string): TextPart => ({ kind: "text", text });
const lines = (count: number): string => Array.from({ length: count }, (_, at) => `line ${at + 1}`).join("\n");

const call = (name: string, view: ToolView, answer: string | null, isError = false): ToolCallItem => ({
  kind: "tool-call",
  id: "c1",
  callId: "call-c1",
  name,
  input: { query: "q" },
  result: answer === null ? null : { body: [part(answer)], isError, images: [] },
  view,
});

const edit = (over: Partial<EditView>): ToolCallItem =>
  call(
    "Edit",
    { kind: "edit", path: "/w/a.ts", change: "update", hunks: [], added: 1, removed: 1, omitted: 0, ...over },
    "ok",
  );

const hunk = (...changed: (readonly ["context" | "add" | "remove", string])[]): DiffHunk => ({
  oldStart: 1,
  newStart: 1,
  lines: changed.map(([op, text]) => ({ op, text: part(text) })),
});

const argOf = (node: ElementNode, name: string): unknown => node.calls.find((made) => made.name === name)?.args[0];

const nodesOf = (node: ElementNode): ElementNode[] => [
  node,
  ...node.children.flatMap((child) => (typeof child === "string" ? [] : nodesOf(child))),
];

type Mark = { readonly tip: unknown; readonly icon: string; readonly press: () => string };

/** A turn of these items drawn with everything open, as the chat draws it again after a press on a copy button. */
function drawn(look: ConversationLook, ...items: TurnItem[]) {
  const turn: Turn = { id: "turn", items, startedAt: 0, endedAt: null, finished: false };
  const [rows] = new ConversationRows().of([turn]) as readonly TurnRows[];
  assert.ok(rows !== undefined);
  let copied: string | undefined;
  const stamps: string[] = [];
  const env = (): DrawEnv => ({
    palette: PALETTE,
    look,
    mono: "",
    disclosure: { isOpen: () => true } as unknown as Disclosure,
    mounted: new Set(),
    heights: new Map(),
    entering: new Set(),
    toggle: () => undefined,
    copied,
    copy: (id) => void (copied = id),
    measured: () => undefined,
    width: 900,
    column: 900,
    turnMeasured: () => undefined,
    images: {
      stateOf: () => ({ kind: "loading" }),
      retry: () => undefined,
      isOpen: () => false,
      toggle: () => undefined,
      appeared: () => false,
    },
    block: (_place, stamp, draw) => {
      stamps.push(stamp);
      return draw();
    },
  });
  const nodes = (): ElementNode[] => {
    const tree = elementTree(drawTurn(env(), rows));
    assert.ok(typeof tree !== "string");
    return nodesOf(tree);
  };
  const marks = (): Mark[] =>
    nodes()
      .filter((node) => String(argOf(node, "id")).endsWith("-copy"))
      .map((node) => ({
        tip: argOf(node, "tooltip"),
        icon: String(nodesOf(node).find(({ tag }) => tag === "svg")?.args?.[0]),
        press: () => {
          let written: string | undefined;
          const click = argOf(node, "on_click") as (event: unknown, cx: unknown) => void;
          click({}, { write_to_clipboard: (text: string) => void (written = text) });
          assert.ok(written !== undefined, "nothing was copied");
          return written;
        },
      }));
  return {
    marks,
    /** What each button says it copies, and what it copies. */
    copies: (): Record<string, string> => Object.fromEntries(marks().map(({ tip, press }) => [tip, press()])),
    /** What the drawing of the blocks hangs on: a block with the same stamp is not drawn again. */
    stamps: (): string => {
      stamps.length = 0;
      nodes();
      return stamps.join("|");
    },
  };
}

for (const look of LOOKS)
  describe(`the copy buttons, in the ${look} look`, () => {
    it("copy a command as it ran, and all it printed with its blank lines", () => {
      const printed = ["one", "", "two", "three", "four", "five", "six"];
      const command = "ls -la && \\\n  echo 'end'";
      const view: ToolView = { kind: "command", command: part(command), output: printed.map(part), exitCode: 0 };
      assert.deepEqual(drawn(look, call("Bash", view, `Exit code 0\n${printed.join("\n")}`)).copies(), {
        "Copy command": command,
        "Copy output": printed.join("\n"),
      });
    });

    it("copy the error of a command that failed, and have none for one that printed nothing or runs", () => {
      const view: ToolView = { kind: "command", command: part("false"), output: [], exitCode: 1 };
      assert.deepEqual(drawn(look, call("Bash", view, "Exit code 1\nboom", true)).copies(), {
        "Copy command": "false",
        "Copy output": "Exit code 1\nboom",
      });
      // Claude Code writes words of its own where a command printed nothing, or went on in the background.
      for (const answer of ["", null, "(Bash completed with no output)"])
        assert.deepEqual(Object.keys(drawn(look, call("Bash", view, answer)).copies()), ["Copy command"]);
    });

    it("have none for a text the conversation does not hold all of", () => {
      const left: TextPart = { kind: "elided", line: 0, start: 0, end: 96_000, bytes: 96_000 };
      const answered = {
        ...call("Lookup", { kind: "other" }, ""),
        result: { body: [part("a"), left], isError: false, images: [] },
      };
      assert.deepEqual(drawn(look, answered).copies(), {});
      const view: ToolView = { kind: "command", command: part("ls"), output: [part("a"), left], exitCode: 0 };
      assert.deepEqual(Object.keys(drawn(look, call("Bash", view, "a")).copies()), ["Copy command"]);
      const unheld: ToolView = { ...view, command: left, output: [] };
      assert.deepEqual(drawn(look, call("Bash", unheld, "")).copies(), {});
      const lined = hunk(["add", "a"]);
      const changes: Partial<EditView>[] = [
        { hunks: [{ ...lined, lines: [...lined.lines, { op: "add", text: left }] }] },
        { hunks: [lined], written: left },
      ];
      for (const change of changes) assert.deepEqual(drawn(look, edit(change)).copies(), {});
      const removed = { ...lined, lines: [...lined.lines, { op: "remove", text: left } as const] };
      assert.deepEqual(drawn(look, edit({ hunks: [removed] })).copies(), { "Copy new text": "a" });
    });

    it("copy all of a result the conversation cuts", () => {
      const long = `${lines(2000)}\n`;
      assert.deepEqual(drawn(look, call("Lookup", { kind: "other" }, long)).copies(), { "Copy result": long });
    });

    it("copy the error of a call that failed, of a read too, and have none for a result with no text", () => {
      const read: ToolView = { kind: "read", path: "/w/a.ts", detail: null };
      for (const view of [read, { kind: "other" } satisfies ToolView])
        assert.deepEqual(drawn(look, call("Read", view, "No such file", true)).copies(), {
          "Copy error": "No such file",
        });
      assert.deepEqual(drawn(look, call("Lookup", { kind: "other" }, " \n")).copies(), {});
    });

    it("copy a program as it ran, beyond what its call shows", () => {
      const code = `\n${lines(900)}\n`;
      const view: ToolView = { kind: "program", language: "JavaScript", code, about: null };
      assert.equal(drawn(look, call("Run", view, null)).copies()["Copy code"], code);
    });

    it("copy what a change left: its kept and added lines, a blank line between two hunks", () => {
      const hunks = [
        hunk(["context", "a"], ["remove", "b"], ["add", "B"]),
        hunk(["remove", "gone"]),
        hunk(["add", "  c"]),
      ];
      assert.deepEqual(drawn(look, edit({ hunks })).copies(), { "Copy new text": "a\nB\n\n  c" });
    });

    it("copy a file written whole, with the lines the conversation leaves out", () => {
      const written = `${lines(30)}\n`;
      const shown = hunk(["add", "line 1"], ["add", "line 2"]);
      const made = edit({ change: "create", hunks: [shown], omitted: 28, written: part(written) });
      assert.deepEqual(drawn(look, made).copies(), { "Copy new text": written });
    });

    it("have none for a change that left no line", () => {
      assert.deepEqual(drawn(look, edit({ hunks: [hunk(["remove", "a"])] })).copies(), {});
      assert.deepEqual(drawn(look, edit({ hunks: [] })).copies(), {});
    });

    it("copy each block of code of an answer without its fence, a shell's and a console's commands", () => {
      const said = "One:\n\n```ts\nconst a = 1;\n\n  b();\n```\n\n```sh\nls\n```\n\n```console\n$ pwd\n/w\n```";
      const answer = drawn(look, { kind: "agent-text", id: "a1", body: [part(said)] });
      assert.deepEqual(
        answer.marks().map(({ press }) => press()),
        ["const a = 1;\n\n  b();", "ls", "pwd"],
      );
    });

    it("have none for an empty block of code, and copy a console's with no command whole", () => {
      const said = "```ts\n```\n\n```sh\n```\n\n```console\nready\n```";
      const answer = drawn(look, { kind: "agent-text", id: "a1", body: [part(said)] });
      assert.deepEqual(answer.copies(), { "Copy code": "ready" });
    });

    it("have a change and a shell's block of code drawn again once theirs copied", () => {
      for (const item of [
        edit({ hunks: [hunk(["add", "a"])] }),
        { kind: "agent-text", id: "a1", body: [part("```sh\nls\n```")] } satisfies TurnItem,
      ]) {
        const shown = drawn(look, item);
        const before = shown.stamps();
        shown.marks()[0]?.press();
        assert.notEqual(shown.stamps(), before);
      }
    });

    it("say they copied, the one pressed last alone, and have their block drawn again", () => {
      const view: ToolView = { kind: "command", command: part("ls"), output: [part("a")], exitCode: 0 };
      const shown = drawn(look, call("Bash", view, "a"));
      const said = () => shown.marks().map(({ tip, icon }) => [tip, icon.replace("mods/chat-view/", "")]);
      const resting = [
        ["Copy command", "copy.svg"],
        ["Copy output", "copy.svg"],
      ];
      assert.deepEqual(said(), resting);
      const before = shown.stamps();

      shown.marks()[1]?.press();
      assert.deepEqual(said(), [resting[0], ["Copied", "check.svg"]]);
      const after = shown.stamps();
      assert.notEqual(after, before);

      shown.marks()[0]?.press();
      assert.deepEqual(said(), [["Copied", "check.svg"], resting[1]]);
      assert.notEqual(shown.stamps(), after);
    });
  });
