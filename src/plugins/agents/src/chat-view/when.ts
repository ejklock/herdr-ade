// The time a conversation last changed, as a list shows it. It is written as a clock time and a date, not as how long ago
// it was, so it stays right however long the list is on screen.
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const twoDigits = (value: number): string => String(value).padStart(2, "0");

/**
 * @param {number} at - The time to write, in milliseconds.
 * @param {number} now - The time it is.
 * @returns {string} `14:32` for a time of today, `Dec 26, 14:32` for one of this year, `Dec 26, 2025` for an earlier one,
 *   in this computer's time zone.
 */
export function stampOf(at: number, now: number): string {
  const [then, today] = [new Date(at), new Date(now)];
  const day = `${MONTHS[then.getMonth()] ?? ""} ${then.getDate()}`;
  if (then.getFullYear() !== today.getFullYear()) return `${day}, ${then.getFullYear()}`;
  const clock = `${twoDigits(then.getHours())}:${twoDigits(then.getMinutes())}`;
  const isToday = then.getMonth() === today.getMonth() && then.getDate() === today.getDate();
  return isToday ? clock : `${day}, ${clock}`;
}
