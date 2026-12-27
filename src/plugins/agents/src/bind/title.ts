// The part of a terminal's title that stays while its agent's conversation does. Agents draw their activity before it: a
// frame of a spinner, which changes ten times a second, or, in Codex, a request that blinks (`[ ! ] Action Required`,
// `tui/src/chatwidget/status_surfaces.rs` of 0.180.0).
const ACTIVITY = /^(?:[\u2800-\u28ff](?: |$)|\[ [!.] \] Action Required(?: \| |$))/;

/** What every title of Grok ends with. */
const GROK_END = " - grok";
/**
 * What Grok 1.0.116 draws before its session's title: that it asks something, a frame of its spinner and the step it is at
 * (`⚠ Action required - ⠦ - Runs it… - Fix it - grok`).
 */
const GROK_ACTIVITY = /^(?:⚠ Action required - )?(?:[\u2800-\u28ff] - (?:.*? - )?)?/;

/**
 * @param {string} title - A terminal's title, as Herdr tells it.
 * @returns {string} The title without the activity drawn before it.
 */
export const steadyTitle = (title: string): string =>
  (title.endsWith(GROK_END) ? title.replace(GROK_ACTIVITY, "") : title).replace(ACTIVITY, "");
