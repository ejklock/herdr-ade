// How Hermes names its sessions and the database it keeps those of a profile in.

const SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/;
const STORE = "/state.db";

/**
 * @param {string} text - A text.
 * @returns {boolean} Whether it can be the id of a session: `local-` and a number, or the time it began for an older one.
 */
export const isHermesSessionId = (text: string): boolean => SESSION_ID.test(text);

/**
 * @param {string} path - A path, written as the machine it is on writes paths.
 * @returns {boolean} Whether it is the one of a Hermes database: each profile has its own.
 */
export const isHermesStore = (path: string): boolean => path.replaceAll("\\", "/").endsWith(STORE);
