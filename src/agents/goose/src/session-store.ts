// How goose names its sessions and the one database it keeps them all in.

const SESSION_ID = /^[0-9A-Za-z_-]{1,128}$/;
const STORE = "/sessions/sessions.db";

/**
 * @param {string} text - A text.
 * @returns {boolean} Whether it can be the id of a session: `20261228_1`, or one another program gave it.
 */
export const isGooseSessionId = (text: string): boolean => SESSION_ID.test(text);

/**
 * @param {string} path - A path, written as the machine it is on writes paths.
 * @returns {boolean} Whether it is the one of goose's database, whatever the folder goose keeps its files in.
 */
export const isGooseStore = (path: string): boolean => path.replaceAll("\\", "/").endsWith(STORE);
