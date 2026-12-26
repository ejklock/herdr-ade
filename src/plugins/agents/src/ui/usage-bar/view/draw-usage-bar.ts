// Draws the usage of the chat's agent as a strip of columns at the top of the input card: the context, each limit window,
// the prompt cache and the cost, each with its value over a thin bar. The strip keeps its height: the columns that do not
// fit the card wrap under it and are cut, so the first ones are those to keep.
import { div } from "gpui-kit";
import type { Color, Element, Entity } from "gpui-kit";
import { Progress, h_flex, v_flex } from "gpui-base";
import type { ContextUse, LimitWindow, TokenTally, UsageSnapshot } from "@herdr-ade/agent-port";
import type { Palette } from "@herdr-ade/look";
import {
  costWords,
  elapsedShare,
  forecastWords,
  hitRate,
  levelOf,
  percentWords,
  resetWords,
  tokenWords,
  type UsageLevel,
} from "#ui/usage-bar/parts.ts";

/** What the strip is drawn through. */
export type UsageBarEnv = {
  readonly palette: Palette;
  /** What is mounted where words move with the clock: the place's small view once it is made, else the words now. */
  readonly ticking: (key: string, read: () => string) => Entity | string;
};

const STRIP_HEIGHT = 62;
/** The least width of a column, which holds a percent and the time left; the columns share the width left over. */
const COLUMN_WIDTH = 116;
/** The input card's own padding, so the first column starts where the card's content does. */
const PADDING = 14;
const LABEL = { size: 11, line: "14px" } as const;
const VALUE = { size: 15, line: "20px" } as const;
const BAR_HEIGHT = 4;
const MARK = { width: 2, height: 8 } as const;
const BAR_MOVE_MS = 300;

/** The theme color of each level's bar and, once it is worth a look, of its value. */
const LEVEL_COLORS: Readonly<Record<UsageLevel, string>> = { calm: "accent", warm: "ansi3", hot: "ansi1" };
/** The bar's amber: the light theme's own is a brown made for text, which does not read as amber on a thin bar. */
const WARM_FILL: Color = "#e09a1f";
const CACHE_COLOR = "ansi2";

/** The bar of a column: how full it is and, for a limit, how much of its time passed. */
type Bar = { readonly percent: number; readonly fill: Color; readonly elapsed?: number | undefined };

/** One column of the strip. */
type Column = {
  readonly id: string;
  readonly label: string;
  /** What the label's line ends with, in the color of a limit reached: when the pace ends the limit. */
  readonly warning?: string | undefined;
  readonly value: string;
  readonly valueColor?: string | undefined;
  readonly detail?: Entity | string | undefined;
  /** The whole measure in words, under the pointer and for a screen reader. */
  readonly meaning: string;
  readonly bar?: Bar | undefined;
};

/** A thin bar filled to the percent, announced with it, and a mark where the window's time is when that is known. */
function drawBar(palette: Palette, { id, meaning }: Column, { percent, fill, elapsed }: Bar): Element {
  const share = Math.min(Math.max(percent, 0), 100);
  const filled = div()
    .id(`${id}-fill`)
    .h(BAR_HEIGHT)
    .w(`${share}%`)
    .rounded_full()
    .bg(fill)
    .transition("width", BAR_MOVE_MS);
  const mark =
    elapsed === undefined
      ? []
      : [
          div()
            .absolute()
            .left(`${100 * elapsed}%`)
            .top((BAR_HEIGHT - MARK.height) / 2)
            .w(MARK.width)
            .h(MARK.height)
            .rounded_full()
            .bg(palette.get("foreground")),
        ];
  return Progress.new(`${id}-progress`)
    .accessibility_label(meaning)
    .value(Math.round(share))
    .relative()
    .w_full()
    .h(BAR_HEIGHT)
    .rounded_full()
    .bg(palette.get("border"))
    .child(filled)
    .children(mark);
}

/** One column: its label, its value with a detail beside it, and its bar; a line parts it from the column before it. */
function drawColumn(palette: Palette, column: Column, index: number): Element {
  const { id, label, warning, value, valueColor = "foreground", detail, meaning, bar } = column;
  const small = (content: Entity | string, color: string): Element =>
    div()
      .text_size(LABEL.size)
      .line_height(LABEL.line)
      .whitespace_nowrap()
      .text_color(palette.get(color))
      .child(content);
  return v_flex()
    .id(id)
    .tooltip(meaning)
    .h(STRIP_HEIGHT)
    .flex_basis(COLUMN_WIDTH)
    .flex_grow(1)
    .min_w(COLUMN_WIDTH)
    .px(PADDING)
    .pt(9)
    .gap(1)
    .border_color(palette.get("border"))
    .border_l(index === 0 ? 0 : 1)
    .child(
      h_flex()
        .justify_between()
        .gap(6)
        .child(small(label, "muted"))
        .children(warning === undefined ? [] : [small(warning, LEVEL_COLORS.hot)]),
    )
    .child(
      h_flex()
        .items_center()
        .gap(6)
        .overflow_hidden()
        .child(
          div()
            .flex_shrink_0()
            .text_size(VALUE.size)
            .line_height(VALUE.line)
            .font_semibold()
            .text_color(palette.get(valueColor))
            .child(value),
        )
        .children(detail === undefined ? [] : [small(detail, "muted").min_w(0).truncate()]),
    )
    .children(
      bar === undefined
        ? []
        : [
            div()
              .pt(4)
              .child(drawBar(palette, column, bar)),
          ],
    );
}

/** The color of a value at its level: the theme's text until the measure is worth a look. */
const valueColorOf = (percent: number): string | undefined =>
  levelOf(percent) === "calm" ? undefined : LEVEL_COLORS[levelOf(percent)];

const fillOf = (palette: Palette, level: UsageLevel): Color =>
  level === "warm" ? WARM_FILL : palette.get(LEVEL_COLORS[level]);

function contextColumn({ palette }: UsageBarEnv, { used, size }: ContextUse): Column {
  const percent = (100 * used) / size;
  const words = `${tokenWords(used)} of ${tokenWords(size)}`;
  return {
    id: "usage-context",
    label: "Context",
    value: percentWords(percent),
    valueColor: valueColorOf(percent),
    detail: words,
    meaning: `Context: ${words} tokens`,
    bar: { percent, fill: fillOf(palette, levelOf(percent)) },
  };
}

function windowColumn({ palette, ticking }: UsageBarEnv, window: LimitWindow, now: number): Column {
  const { label, usedPercent } = window;
  const id = `usage-window-${window.id}`;
  const forecast = forecastWords(window, now);
  const reset = resetWords(window, now);
  const pace = forecast === undefined ? "" : `; at this pace it is reached in ${forecast}`;
  return {
    id,
    label: `${label} limit`,
    warning: forecast === undefined ? undefined : `↯ ${forecast}`,
    value: percentWords(usedPercent),
    valueColor: valueColorOf(usedPercent),
    detail: reset === "" ? undefined : ticking(id, () => `${resetWords(window, Date.now()) || "0m"} left`),
    meaning: `${label} limit: ${percentWords(usedPercent)} used${reset === "" ? "" : `, resets in ${reset}`}${pace}`,
    bar: { percent: usedPercent, fill: fillOf(palette, levelOf(usedPercent)), elapsed: elapsedShare(window, now) },
  };
}

function cacheColumns({ palette }: UsageBarEnv, tokens: TokenTally): Column[] {
  const rate = hitRate(tokens);
  if (rate === undefined) return [];
  const [read, written] = [tokenWords(tokens.cacheRead), tokenWords(tokens.cacheWrite)];
  const meaning = `Prompt cache: ${rate}% of what was sent came from it, ${read} tokens read and ${written} written`;
  const bar = { percent: rate, fill: palette.get(CACHE_COLOR) };
  return [{ id: "usage-cache", label: "Cache", value: `${rate}%`, detail: `${read} read`, meaning, bar }];
}

const costColumn = (usd: number): Column => ({
  id: "usage-cost",
  label: "Cost",
  value: costWords(usd),
  detail: "this session",
  meaning: "Cost of the session at API prices",
});

/**
 * Draws the usage strip.
 *
 * @param {UsageBarEnv} env - The theme and the small views of moving words.
 * @param {UsageSnapshot | undefined} usage - The terminal's usage; undefined when none is known.
 * @returns {Element[]} The strip, to stand at the top of the input card; none when there is nothing to say.
 */
export function drawUsageBar(env: UsageBarEnv, usage: UsageSnapshot | undefined): Element[] {
  if (usage === undefined) return [];
  const { context, tokens, costUsd, windows } = usage;
  const now = Date.now();
  const columns = [
    ...(context === null ? [] : [contextColumn(env, context)]),
    ...windows.map((window) => windowColumn(env, window, now)),
    ...(tokens === null ? [] : cacheColumns(env, tokens)),
    ...(costUsd === null ? [] : [costColumn(costUsd)]),
  ];
  if (columns.length === 0) return [];
  return [
    h_flex()
      .id("chat-usage")
      .w_full()
      .h(STRIP_HEIGHT)
      .flex_shrink_0()
      .flex_wrap()
      .overflow_hidden()
      .border_b(1)
      .border_color(env.palette.get("border"))
      .children(columns.map((column, index) => drawColumn(env.palette, column, index))),
  ];
}
