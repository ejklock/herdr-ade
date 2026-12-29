---
type: Issue
title: Own words with accents reach Claude Code from the chat
description: Own words with an accent or a question mark never reach a question of Claude Code from the chat's card, because hc keys knows no name for them.
status: open
timestamp: 2026-12-29T14:00:41Z
---

## 0117. Own words with accents reach Claude Code from the chat

A question of Claude Code takes the person's own words in the chat's card. The chat types them letter by letter with `hc keys`, which knows no name for an accented letter or a question mark: Herdr 0.1.21 answers `unknown key "é"` and presses none of the keys of that call. So words such as "é só isso?" never reach Claude Code: its field stays open and empty, and the card says the answer failed. It was found on 2026-12-29 while the same field of Pi was written ([issue 0116](0116-the-chat-answers-what-pi-asks.md)); the refusal was seen in `hc`, and Claude Code itself was not tried.

### Scope

- In: the own words of a question of Claude Code, sent whole whatever they hold, a line break too.
- Kept: the field is opened and emptied first, and nothing goes out unless the screen shows it open on the same question.

### Acceptance

- A1: "2 vezes, é só isso?" and words of two lines reach Claude Code as written, seen in its transcript.
- A2: words left in the field by an earlier answer are replaced.

### Plan

The port's answer steps carry a text to paste since issue 0116, and Pi's own words go that way.

- S1: Claude Code's own words are pasted (A1, A2) | files: src/agents/claude-code/src/request.ts, src/agents/claude-code/tests/request.test.ts, test/agents/ | after: none
