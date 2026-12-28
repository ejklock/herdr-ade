// The words, the levels and the shares the usage bar is made of, after the band of the owner's `token-usage` plugin for
// Claude Code. Pure: it imports no Herdr and no kit, and is told the time.
import type { LimitWindow, TokenTally } from "@herdr-ade/agent-port";

/** How close a measure is to its limit. */
export type UsageLevel = "calm" | "warm" | "hot";

const WARM_FROM = 80;
const HOT_FROM = 90;

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/**
 * The level of a measure by how much of it is used.
 *
 * @param {number} usedPercent - The share used, in percent; above 100 when the limit is exceeded.
 * @returns {UsageLevel} `calm` below 80, `warm` from 80 to below 90, `hot` from 90.
 */
export function levelOf(usedPercent: number): UsageLevel {
  if (usedPercent >= HOT_FROM) return "hot";
  return usedPercent >= WARM_FROM ? "warm" : "calm";
}

/**
 * @param {number} usedPercent - The share used, in percent.
 * @returns {string} The rounded percent; "<1%" for a trace and "100%+" for one over the limit.
 */
export function percentWords(usedPercent: number): string {
  if (usedPercent > 100) return "100%+";
  return usedPercent > 0 && usedPercent < 1 ? "<1%" : `${Math.round(usedPercent)}%`;
}

/**
 * @param {number} count - A count of tokens.
 * @returns {string} The count whole below a thousand, else in k or M with at most one decimal.
 */
export function tokenWords(count: number): string {
  if (count < 1000) return String(Math.round(count));
  const tenths = Math.round(count / 100);
  return tenths < 10_000 ? `${tenths / 10}k` : `${Math.round(count / 100_000) / 10}M`;
}

/**
 * The share of what was sent to the model that came from its prompt cache.
 *
 * @param {TokenTally} tokens - The tokens of the session, or of it since its agent was opened.
 * @returns {number | undefined} The rounded percent; undefined before anything was sent.
 */
export function hitRate({ input, cacheRead, cacheWrite }: TokenTally): number | undefined {
  const sent = input + cacheRead + cacheWrite;
  return sent === 0 ? undefined : Math.round((100 * cacheRead) / sent);
}

/**
 * @param {number} usd - A cost in US dollars.
 * @returns {string} The cost with two decimals.
 */
export const costWords = (usd: number): string => `$${usd.toFixed(2)}`;

/** A time in its two largest units: "4d 8h", "1h 17m", "12m" or "<1m". */
function timeWords(ms: number): string {
  if (ms >= DAY_MS) return `${Math.floor(ms / DAY_MS)}d ${Math.floor((ms % DAY_MS) / HOUR_MS)}h`;
  if (ms >= HOUR_MS) return `${Math.floor(ms / HOUR_MS)}h ${Math.floor((ms % HOUR_MS) / MINUTE_MS)}m`;
  return ms >= MINUTE_MS ? `${Math.floor(ms / MINUTE_MS)}m` : "<1m";
}

/** The time left until the window resets; undefined for one that names no reset or whose reset passed. */
function leftOf({ resetsAt }: LimitWindow, now: number): number | undefined {
  const left = resetsAt === null ? Number.NaN : Date.parse(resetsAt) - now;
  return left > 0 ? left : undefined;
}

/**
 * @param {LimitWindow} window - A limit window.
 * @param {number} now - The time, in milliseconds since the epoch.
 * @returns {string} The time left until it resets; empty when that is not known or passed.
 */
export function resetWords(window: LimitWindow, now: number): string {
  const left = leftOf(window, now);
  return left === undefined ? "" : timeWords(left);
}

/**
 * How much of a window has passed.
 *
 * @param {LimitWindow} window - A limit window.
 * @param {number} now - The time, in milliseconds since the epoch.
 * @returns {number | undefined} Its share, from 0 to 1; undefined with no known length or reset, and for a reset farther than the
 *   window is long.
 */
export function elapsedShare(window: LimitWindow, now: number): number | undefined {
  const left = leftOf(window, now);
  if (left === undefined || window.minutes === null) return undefined;
  const share = 1 - left / (window.minutes * MINUTE_MS);
  return share >= 0 ? share : undefined;
}

/**
 * When the limit is reached, for a window whose pace so far reaches it before the reset. The pace is the window's average, which
 * needs no stored history.
 *
 * @param {LimitWindow} window - A limit window.
 * @param {number} now - The time, in milliseconds since the epoch.
 * @returns {string | undefined} The time until the limit; undefined at a pace that lasts, with nothing used and at the limit.
 */
export function forecastWords(window: LimitWindow, now: number): string | undefined {
  const { usedPercent, minutes } = window;
  const share = elapsedShare(window, now);
  if (share === undefined || minutes === null || usedPercent <= 0 || usedPercent >= 100) return undefined;
  const length = minutes * MINUTE_MS;
  const untilLimit = ((100 - usedPercent) * share * length) / usedPercent;
  return untilLimit < (1 - share) * length ? timeWords(untilLimit) : undefined;
}
