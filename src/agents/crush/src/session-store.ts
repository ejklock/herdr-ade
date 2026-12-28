// How Crush names its sessions and the database it keeps those of a folder in.

const SESSION_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const STORE = "/crush.db";

/**
 * @param {string} text - A text.
 * @returns {boolean} Whether it is the id of a session a person has: that of a sub-agent's is made of two others.
 */
export const isCrushSessionId = (text: string): boolean => SESSION_ID.test(text);

/**
 * @param {string} path - A path, written as the machine it is on writes paths.
 * @returns {boolean} Whether it is the one of a Crush database, whatever the folder it is kept in: each project has its own,
 *   and the person may name another.
 */
export const isCrushStore = (path: string): boolean => path.replaceAll("\\", "/").endsWith(STORE);
