---
type: Issue
title: Each tool call of the chat says what it did in one line
description: Tool calls with no drawing of their own show raw JSON and a cut result; each gets one readable line with its result folded, in the Terminal and Cards looks.
status: in-progress
timestamp: 2026-12-28T14:20:09Z
---

## 0109. Each tool call of the chat says what it did in one line

## Each tool call of the chat says what it did in one line

The chat draws ten of Claude Code's tools by what they did. Every other tool falls to a generic drawing: its input as indented JSON over its raw result, in a box that cuts the text at a fixed height. In this project's own conversations that is about a fifth of the calls (3.6 of 18.5 thousand on 2026-12-28), most of them `codemode`, whose program shows as one string full of `\n`, and `SendMessage`. `ToolSearch` even shows "(No output)" when it loaded tools, because its result holds `tool_reference` blocks, which the reader drops.

### Scope


- In: the calls of a tool group, in both conversation looks ("Terminal" and "Cards"), for every agent: a line that says what the call did, and its result folded under it. Claude Code's web, code, message and tool-loading calls get a drawing of their own.
- In: the group's title, and the change to a file and the sub-agent row where the "Cards" look changes them.
- In: the finish of the "Terminal" look: the tints of a diff and the block of code in an answer, as prototype A draws them.
- Kept: the shell block of a command, what a diff shows and how it is cut, the questions, the plans and the refused calls; the order of the calls; the setting and its default.
- Out: grouping the calls by tool; sentences in place of the tool's name; a third look.
- Not yet specified: the same drawings for the web tools of the other agents, asked about before their slice.

### Decision

- 2026-12-28 (owner, from four HTML prototypes) "Terminal" is drawn as prototype A and "Cards" as prototype B. Not taken: C, the calls grouped by tool, which loses their order; D, sentences ("Searched the web 5 times"), which leaves the terminal's look chosen in [issue 0038](0038-chat-view-beside-a-running-agent-read-from-its-transcript.md) on 2026-12-18.
- 2026-12-28 (owner) in an open group, a command and a `codemode` call show their first lines and a failed call its whole error; any other result stays folded behind its call's line until it is pressed, a web search showing only its count and time. Not taken: the first three lines of every result; everything folded but the errors.

Prototype A, the "Terminal" look:

```
v 6 tools  ToolSearch, WebSearch x5                               ok
  * ToolSearch   WebSearch, WebFetch                        2 loaded
  * WebSearch    libvirt venus "virgl_render_server" ...  9 links · 6s
      fix(gpu): refuse Venus on macOS and fail fast...    github.com
      ... +8 links
  * codemode     5 lines of JavaScript
      const R = '/Volumes/Developer/www/klock-tecnologia';
      ... +4 lines
  * SendMessage  -> coder · Corrige os nits da rodada 2          sent
  * agent-memory memory_write · kind: task
```

Prototype B, the "Cards" look, draws the same rows with an icon in a tile per call, the detail in a pill, the links as small cards and the rest in the wells the look already has.

### Acceptance


- A1: no call of any agent shows its input as JSON with braces and quotes: one field goes on the call's line, the others as `field value` lines.
- A2: in an open group, a command and a `codemode` call show their first lines and "… +N lines", a failed call shows its whole error in the blocked color, and any other result opens when its call's line is pressed, with the same "… +N lines" when it is long.
- A3: a web search shows its query, how many links it found and how long it took; its links show title and site, and a press opens an `http` or `https` address in the person's browser and nothing else.
- A4: `codemode` shows its program as lines of code, `SendMessage` who it wrote to and the summary, `ToolSearch` the tools it loaded, and a tool of an MCP server the server's name and the tool's.
- A5: a call whose input or record is missing a field, is of the wrong shape or was cut by the reader helper is drawn by the general rule, and never breaks the turn.
- A6: "Cards" matches prototype B and "Terminal" prototype A, on a wide pane and on one 420 pixels wide, with no text over the pane's edge.
- A7: opening a long conversation takes no longer than before, by the frame time the app writes with `HERDR_APP_BENCH`; `frame-time.bench.ts` does not end today ([issue 0111](0111-the-frame-time-bench-measures-the-chat-as-it-is-drawn-today.md)).

### Plan

The conversation port gains the views the drawings need, the Claude Code adapter fills them from the call's input and its `toolUseResult`, `rows.ts` turns each into one row shape, and both looks draw that shape. The general rule comes first, so every agent gains from the first slice.

- S1: a call with no view of its own shows its main field on its line, and its other fields and its result's first lines once that line is pressed, a failed call its error at once, in both looks; the group's title counts repeated tools (`WebSearch ×5`) (A1, A2, A5) | files: src/plugins/agents/src/chat-view/rows.ts, src/plugins/agents/src/ui/conversation/view/ | after: none | done | proof: `node --test src/plugins/agents/tests/chat-view/rows.test.ts src/plugins/agents/tests/ui/conversation/tool-call-lines.test.ts src/plugins/agents/tests/ui/conversation/scroll-box.test.ts`
- S2: a web search and a page read by Claude Code show their links, time and size, and a link opens in the browser (A3, A5) | files: src/agents/port/, src/agents/kit/, src/agents/claude-code/, src/plugins/agents/src/ | after: S1 | done | proof: `node --test src/agents/claude-code/tests/tool-views.test.ts src/plugins/agents/tests/chat-view/rows.test.ts src/plugins/agents/tests/ui/conversation/tool-call-lines.test.ts`
- S3: `codemode`, `SendMessage`, `ToolSearch` and the tools of an MCP server show what they did (A4, A5) | files: src/agents/port/, src/agents/claude-code/, src/plugins/agents/src/ | after: S2 | done | proof: as S2
- S4: a group of calls in the "Cards" look as prototype B: icon tiles, detail pills and link cards, and what a command says it does in both looks (A6) | files: src/agents/port/, src/agents/kit/, src/agents/claude-code/, src/plugins/agents/src/, src/plugins/agents/mods/chat-view/ | after: S3 | done | proof: `node --test src/plugins/agents/tests/ui/conversation/tool-call-lines.test.ts src/plugins/agents/tests/chat-view/rows.test.ts`, and shots of both looks at two widths
- S4b: the change to a file and the sub-agent row in the "Cards" look as prototype B (A6) | files: src/plugins/agents/src/ui/conversation/view/, src/plugins/agents/src/ui/sub-agent/view/, src/plugins/agents/mods/chat-view/ | after: S4 | done | proof: `node --test src/plugins/agents/tests/ui/conversation/tool-call-lines.test.ts src/plugins/agents/tests/ui/conversation/sub-agent-row.test.ts`, and shots as below
- S5: the change to a file in the chat's quiet tints, one mark per changed stretch and dim line numbers, in both looks; the editor's diff keeps the strong tints of [issue 0011](0011-changes-panel-and-side-by-side-diff-pane.md) (A6) | files: src/core/look/src/diff-tints.ts, src/plugins/agents/src/chat-view/word-diff.ts, src/plugins/agents/src/ui/conversation/view/draw-tools.ts | after: S4b | done | proof: `node --test src/core/look/tests/diff-tints.test.ts src/plugins/agents/tests/chat-view/word-diff.test.ts src/plugins/agents/tests/ui/conversation/tool-call-lines.test.ts`
- S5b: the line of a call and the sub-agent's row in the "Terminal" look as prototype A: what a call came to at the right edge, "running" in words, the chevron beside what it opens (A6) | files: src/plugins/agents/src/ui/conversation/view/, src/plugins/agents/src/ui/sub-agent/view/ | after: S5 | done | proof: `node --test src/plugins/agents/tests/ui/conversation/tool-call-lines.test.ts src/plugins/agents/tests/ui/conversation/sub-agent-row.test.ts`, and shots as below
- S5c: a `codemode` program in the theme's syntax colors, in both looks (A6) | files: src/plugins/agents/src/chat-view/, src/plugins/agents/src/ui/conversation/view/draw-tools.ts | after: S5b | done | proof: `node --test src/plugins/agents/tests/chat-view/program-syntax.test.ts src/plugins/agents/tests/ui/conversation/tool-call-lines.test.ts`, and shots as below
- S6: the frame time of a long conversation in the app, before and after this issue (A7) | files: none | after: S5c | done | proof: `HERDR_APP_BENCH` in Herdr 0.1.21 on Linux, 61 turns, two rounds of each version in turn: the frames of an opening take 772 ms on main and 755 ms now, those of a scroll 5865 and 4962, those of opening two groups 636 and 534, and Herdr stops no draw

Each slice that changes a drawing also ends with a shot of the real app, dark theme, showing the prototype's own calls beside the prototype's picture; what still differs is named in the slice's hand-back.
