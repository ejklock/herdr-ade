// Whether anything in the chat's state waits for the next look at the app. Pure: it imports no Herdr and no kit.
import type { Model } from "#ui/conversation/model.ts";

/** Whether a search for the conversation goes on that the chat does not say yet. */
const searchUntold = ({ session, search }: Pick<Model, "session" | "search">): boolean =>
  session.kind === "finding" && search?.told !== true;

/** Whether the keyboard is asked for, or on its way to the field. */
const keyboardMoves = ({ keyboard, keyboardLanding }: Pick<Model, "keyboard" | "keyboardLanding">): boolean =>
  keyboard.due !== undefined || keyboardLanding !== undefined;

/**
 * Whether a chat on screen has nothing under way that a look moves on: its pane is known and holds the keyboard it asked
 * for, no search for the conversation is still to be said, no completion menu is open, no message sent waits to be shown,
 * and the pill shows no mark, so no turn runs, no request waits for the person and no Done is about to fade.
 *
 * @param {Model} model - The chat's state.
 * @returns {boolean} True when only a change of the app or a press gives a look something to do.
 */
export function settled({
  session,
  search,
  laidOut,
  onScreen,
  ownPane,
  keyboard,
  keyboardLanding,
  composer,
  scroll,
  pill,
}: Model): boolean {
  if (!laidOut || !onScreen) return false;
  if (ownPane.own === undefined || ownPane.arrived !== undefined) return false;
  if (keyboardMoves({ keyboard, keyboardLanding }) || searchUntold({ session, search })) return false;
  if (composer.menu.shownKind !== undefined || scroll.pending.length > 0) return false;
  return pill.mark.kind === "hidden" || !pill.mark.visible;
}
