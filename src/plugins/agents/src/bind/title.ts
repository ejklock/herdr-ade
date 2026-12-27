// The part of a terminal's title that stays while its agent's conversation does. Agents draw their activity before it: a
// frame of a spinner, which changes ten times a second, or, in Codex, a request that blinks (`[ ! ] Action Required`,
// `tui/src/chatwidget/status_surfaces.rs` of 0.180.0).
const ACTIVITY = /^(?:[\u2800-\u28ff](?: |$)|\[ [!.] \] Action Required(?: \| |$))/;

/**
 * @param {string} title - A terminal's title, as Herdr tells it.
 * @returns {string} The title without the activity drawn before it.
 */
export const steadyTitle = (title: string): string => title.replace(ACTIVITY, "");
