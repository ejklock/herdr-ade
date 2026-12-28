// The press in the chat's messages that waits for its release, which says whether it selected anything, so whether the
// chat asks for the keyboard and whether the messages hold a selection. It imports the kit's types only.
import type { MouseButtonEvent, Point } from "gpui-kit";

/** A movement this long or longer, in a straight line from the press to the release, is a drag. */
const DRAG_DISTANCE = 3;

/**
 * Whether a press and its release are a plain click, which selects nothing: a single press, without Shift, that moved
 * less than a drag.
 *
 * @param {MouseButtonEvent} press - The press.
 * @param {Point} released - Where the mouse was released.
 * @returns {boolean} Whether it selected nothing.
 */
const selectsNothing = ({ click_count, modifiers, position }: MouseButtonEvent, released: Point): boolean =>
  click_count === 1 && !modifiers.shift && Math.hypot(released.x - position.x, released.y - position.y) < DRAG_DISTANCE;

/**
 * One per copy of the chat, since several are open at once.
 *
 * A press in the messages asks for no keyboard, for facts measured in Herdr 0.1.21. The focused field with nothing
 * selected takes the copy key and does nothing with it, so a field given the keyboard after a selection leaves nothing
 * copied. A drag begun on what cannot be selected copies only when something in the chat holds the focus, so the message
 * area tracks a handle of its own, which the kit gives the focus on a press beside a text. The text a selection is made
 * on takes the focus on a handle of its own instead, which the chat can neither read nor name: a selection is therefore
 * held by what the presses and the looks at the focus say, never by what a handle says of having it.
 */
export class RowPress {
  private press: MouseButtonEvent | undefined;
  /** Set from a press in the messages until the root hears that same press. */
  private unheardByRoot = false;
  /** Set from a press in the messages until the release of a plain click, a press elsewhere in the chat or `endHold`. */
  private selecting = false;

  /**
   * Remembers a press in the messages, which the kit tells of before the root hears it.
   *
   * @param {MouseButtonEvent} press - The press.
   */
  down(press: MouseButtonEvent): void {
    this.press = press;
    this.unheardByRoot = true;
    this.selecting = true;
  }

  /**
   * Whether the messages hold a selection, or one being made: the last press in them is still down or ended as anything
   * but a plain click, and since then no press elsewhere in the chat came and `endHold` was not called.
   *
   * @returns {boolean} Whether they do.
   */
  holdsSelection(): boolean {
    return this.selecting;
  }

  /**
   * Ends the hold of a selection with no press: a look found that the focus left the chat's pane, the chat gave the
   * keyboard, for an ask or at the choice of what a sub-agent's view shows, or a "focus" command asked for the chat.
   */
  endHold(): void {
    this.selecting = false;
  }

  /**
   * Takes the press the root hears. One outside the messages ends the hold of a selection and forgets any press before
   * it, whose release went unheard.
   *
   * @returns {boolean} Whether the press was in the messages.
   */
  takeRootDown(): boolean {
    const inMessages = this.unheardByRoot;
    this.unheardByRoot = false;
    if (!inMessages) {
      this.press = undefined;
      this.selecting = false;
    }
    return inMessages;
  }

  /**
   * Forgets the press remembered, at a release anywhere in the window. A plain click ends the hold of a selection.
   *
   * @param {MouseButtonEvent} release - The release.
   * @returns {boolean} Whether it ends a plain click in the messages.
   */
  release({ position }: MouseButtonEvent): boolean {
    const press = this.press;
    this.press = undefined;
    const plain = press !== undefined && selectsNothing(press, position);
    if (plain) this.selecting = false;
    return plain;
  }
}
