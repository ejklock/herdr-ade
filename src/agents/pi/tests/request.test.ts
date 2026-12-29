import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { piRequestKeys, readPiRequest } from "#pi/request.ts";
import type { AgentRequest, KeyStep, RequestAnswer, Turn } from "@herdr-ade/agent-port";

// What Pi's question extension waits for, read off its screen and the open call, and the keys that answer it. How the
// screens were captured is in `fixtures/README.md`; the answers the keys gave are what Pi recorded in those runs.

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "ask");
const screen = (name: string): string => readFileSync(join(FIXTURES, `${name}.txt`), "utf8");

const SUITES = {
  question: "Which suites should run before the release?",
  header: "Tests",
  multiSelect: true,
  options: [
    { label: "Unit", description: "Fast, on every package" },
    { label: "Heavy", description: "Installs and bundles, a few minutes" },
    { label: "Docker", description: "The whole app, offline" },
  ],
};
const BRANCH = {
  question: "Which branch does the release leave from?",
  header: "Branch",
  options: [
    { label: "main", description: "What is merged now" },
    {
      label: "release/next",
      description:
        "A branch cut today, which takes only fixes until the release is out and is then merged back into main",
    },
  ],
};
const LONG = {
  question: "Which of these long names should the release branch carry when it leaves the main one?",
  header: "Name",
  options: [
    {
      label: "release/2026-12-29-with-a-long-name-that-wraps-around",
      description: "The date first, then what it holds, so the branches sort by day in every list",
    },
    { label: "next", description: "Short" },
  ],
};
const MANY_LONG = {
  ...LONG,
  question: "Which of these long names may a release branch carry when it leaves the main one?",
  header: "Names",
  multiSelect: true,
};

const LAYOUT = {
  question: "Which layout should the list take?",
  header: "Layout",
  options: [
    { label: "Grid", description: "Two columns", preview: "[a] [b]\n[c] [d]" },
    { label: "List", description: "One column", preview: "[a]\n[b]" },
  ],
};

/** One turn whose last item is a call of the tool with these arguments, with no result unless one is given. */
const calling = (
  input: Record<string, unknown>,
  more: { name?: string; callId?: string; done?: boolean } = {},
): Turn[] => [
  {
    id: "turn-1",
    items: [
      { kind: "person", id: "person-1", body: [{ kind: "text", text: "Prepare the release." }], images: [] },
      {
        kind: "tool-call",
        id: "call-item-1",
        callId: more.callId ?? "call_1",
        name: more.name ?? "ask_user_question",
        input,
        result: more.done === true ? { text: "User has answered your questions", isError: false, images: [] } : null,
        view: { kind: "other" },
      },
    ],
    startedAt: 1,
    endedAt: 2,
    finished: false,
  } as Turn,
];
const asking = (...questions: readonly object[]): Turn[] => calling({ questions });

type Question = Extract<AgentRequest, { kind: "question" }>;
type Review = Extract<AgentRequest, { kind: "review" }>;

const question = (text: string, turns: readonly Turn[]): Question => {
  const request = readPiRequest(text, turns);
  assert.equal(request?.kind, "question");
  return request as Question;
};
const review = (text: string, turns: readonly Turn[]): Review => {
  const request = readPiRequest(text, turns);
  assert.equal(request?.kind, "review");
  return request as Review;
};
const ticks = (request: Question) => request.options.map((option) => option.ticked);
const chosen = (request: Question) => request.options.map((option) => option.chosen);

describe("readPiRequest: one question", () => {
  it("reads a question of one option with its options' descriptions and the row for own words", () => {
    const request = question(screen("single"), asking(BRANCH));
    assert.deepEqual(
      { ...request, same: "" },
      {
        kind: "question",
        tabs: [{ label: "Branch", answered: false }],
        tab: 0,
        text: BRANCH.question,
        multiple: false,
        options: BRANCH.options.map((option) => ({ ...option, ticked: undefined, chosen: false })),
        ownAnswer: true,
        ownOpen: false,
        cursor: 0,
        same: "",
      },
    );
  });

  it("tells the field for own words is open, with the same identity as before", () => {
    const request = question(screen("single-own-words"), asking(BRANCH));
    assert.deepEqual([request.ownOpen, request.cursor], [true, undefined]);
    assert.equal(request.same, question(screen("single"), asking(BRANCH)).same);
  });

  it("reads a question of several options with its ticks, whose last row is named Submit when it is the last question", () => {
    const request = question(screen("alone"), asking(SUITES));
    assert.deepEqual([request.multiple, request.ownAnswer, request.cursor], [true, false, 0]);
    assert.deepEqual(ticks(request), [true, false, false]);
  });

  it("reads the whole words of a narrow terminal, where labels are cut and text wraps", () => {
    const turns = asking(MANY_LONG, LONG);
    const several = question(screen("narrow-several"), turns);
    assert.deepEqual(
      [several.tab, several.text, several.options[0]?.label],
      [0, MANY_LONG.question, LONG.options[0]?.label],
    );
    assert.deepEqual(ticks(several), [true, false]);
    const single = question(screen("narrow-single"), turns);
    assert.deepEqual(
      [single.tab, single.text, single.options[0]?.description],
      [1, LONG.question, LONG.options[0]?.description],
    );
  });

  it("tells two calls that ask the same question apart", () => {
    const first = question(screen("single"), calling({ questions: [BRANCH] }, { callId: "call_1" }));
    const second = question(screen("single"), calling({ questions: [BRANCH] }, { callId: "call_2" }));
    assert.notEqual(first.same, second.same);
  });

  it("reads an option with no description, and one whose description starts with a check", () => {
    const options = [{ label: "main" }, { label: "release/next", description: "✔ the safe one" }];
    const text = screen("single")
      .replace("     What is merged now\n", "")
      .replace(/A branch cut today.*/, "✔ the safe one");
    const request = question(text, asking({ ...BRANCH, options }));
    assert.deepEqual(chosen(request), [false, false]);
    assert.deepEqual(
      request.options.map((option) => option.description),
      [undefined, "✔ the safe one"],
    );
  });
});

describe("readPiRequest: several questions", () => {
  const turns = asking(SUITES, BRANCH);

  it("tells the question shown by its text, and which are answered", () => {
    const first = question(screen("several"), turns);
    assert.deepEqual(
      [first.tab, first.tabs],
      [
        0,
        [
          { label: "Tests", answered: false },
          { label: "Branch", answered: false },
        ],
      ],
    );
    const ticked = question(screen("several-ticked"), turns);
    assert.deepEqual(ticks(ticked), [true, false, true]);
    assert.deepEqual(
      ticked.tabs.map((tab) => tab.answered),
      [true, false],
    );
    assert.equal(ticked.same, first.same);
  });

  it("puts the highlight on no option while it is on the row for own words or on the last one", () => {
    const own = question(screen("several-own-row"), turns);
    const next = question(screen("several-next"), turns);
    assert.deepEqual([own.cursor, own.ownOpen], [undefined, true]);
    assert.deepEqual([next.cursor, next.ownOpen], [undefined, false]);
  });

  it("tells the questions of one call apart, and two reviews with other answers", () => {
    const pair = asking(MANY_LONG, LONG);
    assert.notEqual(question(screen("narrow-several"), pair).same, question(screen("narrow-single"), pair).same);
    const other = screen("review-complete").replace("→ Heavy", "→ Unit");
    const both = asking(BRANCH, SUITES);
    assert.notEqual(review(screen("review-complete"), both).same, review(other, both).same);
  });

  it("reads the question shown when other calls of the turn are open after it", () => {
    const [turn] = asking(BRANCH);
    const [bash] = calling({ command: "ls" }, { name: "bash", callId: "call_2" });
    const [second] = calling({ questions: [SUITES] }, { callId: "call_3" });
    assert.ok(turn !== undefined && bash !== undefined && second !== undefined);
    const turns = [{ ...turn, items: [...turn.items, ...bash.items, ...second.items] }];
    assert.equal(question(screen("single"), turns).text, BRANCH.question);
    assert.equal(question(screen("alone"), turns).text, SUITES.question);
  });

  it("marks the option chosen before, on a question the person came back to", () => {
    const request = question(screen("back"), asking(BRANCH, SUITES));
    assert.deepEqual([request.tab, chosen(request)], [0, [true, false]]);
  });

  it("reads a question answered before in own words of two lines", () => {
    const request = question(screen("back-own-words"), asking(BRANCH, SUITES));
    assert.deepEqual([request.tab, chosen(request), request.ownOpen], [0, [false, false], false]);
  });

  it("reads the review with what is answered so far, and with every answer", () => {
    const partial = review(screen("review"), turns);
    assert.deepEqual(partial.answers, [{ label: "Tests", answer: "Unit, Docker" }]);
    assert.deepEqual(
      partial.tabs.map((tab) => tab.answered),
      [true, false],
    );
    assert.deepEqual(
      partial.options.map((option) => option.label),
      ["Submit answers", "Cancel"],
    );
    assert.equal(partial.cursor, 0);
    const complete = review(screen("review-complete"), asking(BRANCH, SUITES));
    assert.deepEqual(complete.answers, [
      { label: "Branch", answer: "main" },
      { label: "Tests", answer: "Heavy" },
    ]);
    assert.equal(review(screen("review-cancel"), asking(BRANCH, SUITES)).cursor, 1);
  });

  it("reads the review of a narrow terminal, where an answer starts under its arrow", () => {
    const { answers } = review(screen("narrow-review"), asking(MANY_LONG, LONG));
    assert.deepEqual(answers, [{ label: "Names", answer: `${LONG.options[0]?.label}, next` }]);
  });
});

describe("readPiRequest: no request", () => {
  const none = (text: string, turns: readonly Turn[]) => assert.equal(readPiRequest(text, turns), undefined);

  it("reads none once the question is answered, or with no open call of the tool", () => {
    none(screen("answered"), asking(BRANCH));
    none(screen("single"), []);
    none(screen("single"), calling({ questions: [BRANCH] }, { done: true }));
    none(screen("single"), calling({ questions: [BRANCH] }, { name: "ask" }));
  });

  it("reads none when the screen shows other words than the call", () => {
    none(screen("single"), asking({ ...BRANCH, question: "Which tag does the release leave from?" }));
    none(screen("single"), asking({ ...BRANCH, options: [...BRANCH.options].reverse() }));
    none(screen("several"), asking(SUITES));
  });

  it("reads none while the notes are open, the dialog is folded, or a small terminal cuts it", () => {
    none(screen("notes"), asking(BRANCH, SUITES));
    none(screen("folded"), asking(BRANCH, SUITES));
    none(`${screen("single")}\n${screen("folded")}`, asking(BRANCH));
    none(screen("short"), asking(MANY_LONG, LONG));
    none(screen("review-complete").replace("  ● Branch\n", "↑\n"), asking(BRANCH, SUITES));
  });

  it("reads none when options carry a preview, which the card does not show, drawn or not", () => {
    none(screen("preview"), asking(LAYOUT));
    none(screen("preview-own-row"), asking(LAYOUT));
    const { options } = LAYOUT;
    const plain = { ...LAYOUT, options: options.map(({ label, description }) => ({ label, description })) };
    none(screen("preview"), asking(plain));
    assert.equal(readPiRequest(screen("preview-own-row"), asking(plain))?.kind, "question");
  });

  it("reads none with a saved note, long notes open, or a last row cut below", () => {
    none(screen("saved-note"), asking(BRANCH));
    none(screen("notes-long"), asking(BRANCH));
    none(screen("saved-note").replace(" Note for this answer: hi", "↓"), asking(BRANCH));
  });

  it("reads none in another language", () => {
    none(
      screen("single").replace("Enter to select · ↑/↓ to navigate", "Enter para selecionar · ↑/↓ para navegar"),
      asking(BRANCH),
    );
  });

  it("reads none on a question of several options that holds own words, which the ticks would send unseen", () => {
    none(screen("several").replace("4. [ ] Type something.", "4. [✔] and the docs"), asking(SUITES, BRANCH));
    none(screen("several-own-row").replace("❯ 4. [ ]", "❯ 4. [✔] and the docs"), asking(SUITES, BRANCH));
  });

  it("reads none from a call whose arguments are not the tool's", () => {
    for (const questions of [
      undefined,
      "text",
      [],
      [null],
      [{ question: 1, options: [] }],
      [{ ...BRANCH, options: [{}] }],
    ])
      none(screen("single"), calling({ questions }));
  });
});

describe("piRequestKeys", () => {
  const SET = asking(SUITES, BRANCH);
  const keys = (request: AgentRequest, answer: RequestAnswer) =>
    piRequestKeys(request, answer)?.map((step: KeyStep) => step.keys ?? step.text);
  const single = question(screen("single"), asking(BRANCH));
  const open = question(screen("single-own-words"), asking(BRANCH));

  it("chooses an option by its number, leaving the field for own words first", () => {
    assert.deepEqual(keys(single, { kind: "choose", option: 1 }), [["2"]]);
    assert.deepEqual(keys(open, { kind: "choose", option: 1 }), [["ctrl+u", "up", "2"]]);
    assert.equal(keys(single, { kind: "choose", option: 2 }), undefined);
    assert.equal(keys(single, { kind: "choose", option: -1 }), undefined);
    assert.equal(keys(question(screen("several"), SET), { kind: "choose", option: 0 }), undefined);
  });

  it("changes only the ticks that differ, then confirms on the last row from wherever the highlight is", () => {
    const answer: RequestAnswer = { kind: "tick", options: [1, 2] };
    assert.deepEqual(keys(question(screen("several"), SET), answer), [["2", "3", "up", "enter"]]);
    assert.deepEqual(keys(question(screen("several-ticked"), SET), answer), [["1", "2", "up", "enter"]]);
    assert.deepEqual(keys(question(screen("several-next"), SET), answer), [["1", "2", "enter"]]);
    assert.deepEqual(keys(question(screen("several-own-row"), SET), answer), [
      ["ctrl+u", "up", "1", "2", "up", "up", "up", "enter"],
    ]);
    assert.equal(keys(single, answer), undefined);
    assert.equal(keys(question(screen("several"), SET), { kind: "tick", options: [3] }), undefined);
  });

  it("pastes own words whole, once the field is open on the same question and emptied", () => {
    const words = "2 vezes, é só isso?\nE a É também";
    const steps = piRequestKeys(single, { kind: "own", text: words });
    assert.deepEqual(
      steps?.map((step) => step.keys ?? step.text),
      [["3"], ["ctrl+e", "ctrl+u"], words],
    );
    for (const step of steps?.slice(1) ?? []) {
      assert.equal(step.when?.(single), false);
      assert.equal(step.when?.(open), true);
      assert.equal(step.when?.({ ...open, same: "another" }), false);
    }
    for (const text of ["", "  \n", "a\u001b[A", "a\rb"]) assert.equal(keys(single, { kind: "own", text }), undefined);
    assert.equal(keys(question(screen("several"), SET), { kind: "own", text: "x" }), undefined);
  });

  it("goes back and on between questions, and nowhere from a question alone or back from the first", () => {
    const second = question(screen("narrow-single"), asking(MANY_LONG, LONG));
    assert.deepEqual(keys(second, { kind: "back" }), [["left"]]);
    assert.deepEqual(keys(second, { kind: "skip" }), [["right"]]);
    const open = { ...second, ownOpen: true, cursor: undefined };
    assert.deepEqual(keys(open, { kind: "back" }), [["ctrl+u", "up", "left"]]);
    assert.deepEqual(keys(open, { kind: "skip" }), [["ctrl+u", "up", "right"]]);
    assert.equal(keys(question(screen("several"), SET), { kind: "back" }), undefined);
    assert.equal(keys(single, { kind: "back" }), undefined);
    assert.equal(keys(single, { kind: "skip" }), undefined);
  });

  it("answers the review with the arrows, since its rows take no number", () => {
    const first = review(screen("review-complete"), asking(BRANCH, SUITES));
    const last = review(screen("review-cancel"), asking(BRANCH, SUITES));
    assert.deepEqual(keys(first, { kind: "choose", option: 0 }), [["enter"]]);
    assert.deepEqual(keys(first, { kind: "choose", option: 1 }), [["down", "enter"]]);
    assert.deepEqual(keys(last, { kind: "choose", option: 0 }), [["up", "enter"]]);
    assert.deepEqual(keys(first, { kind: "back" }), [["left"]]);
    assert.equal(keys(first, { kind: "skip" }), undefined);
    assert.equal(keys(first, { kind: "choose", option: 2 }), undefined);
  });

  it("dismisses with Esc", () => assert.deepEqual(keys(single, { kind: "dismiss" }), [["escape"]]));
});
