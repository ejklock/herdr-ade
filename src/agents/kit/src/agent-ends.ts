// The ends of the sub-agents of a conversation that are told after the call that started each: which end is which call's.
import { firstFrom, putInPlace } from "./placed-turns.ts";

/** The place of a message that says something of a sub-agent: its end, or undefined where a call starts it. */
type Mark<End> = { readonly seq: number; readonly end: End | undefined };

const seqOf = ({ seq }: Mark<unknown>): number => seq;

/** What is told of each sub-agent, by its id: the calls that started it or took it up again, and the ends told of it. */
export class AgentEnds<End extends object> {
  private readonly touch: (seq: number) => void;
  private readonly marks = new Map<string, Mark<End>[]>();

  /** @param {(seq: number) => void} touch - Has the turn that holds the call at a place drawn again, for its end changed. */
  constructor(touch: (seq: number) => void) {
    this.touch = touch;
  }

  /** Forgets everything told. */
  clear(): void {
    this.marks.clear();
  }

  /** Holds that the call at a place starts a sub-agent, or takes it up again. */
  started(agentId: string, seq: number): void {
    this.mark(agentId, { seq, end: undefined });
  }

  /** Holds the end of a sub-agent, told at a place. */
  ended(agentId: string, seq: number, end: End): void {
    this.mark(agentId, { seq, end });
  }

  /**
   * @param {string} agentId - The sub-agent.
   * @param {number} seq - The place of a call that started it.
   * @returns {End | undefined} The end told last after that call and before another took it up again; undefined for none.
   */
  after(agentId: string, seq: number): End | undefined {
    const marks = this.marks.get(agentId) ?? [];
    let end: End | undefined;
    for (let index = firstFrom(marks, seq + 1, seqOf); index < marks.length; index += 1) {
      const mark = marks[index];
      if (mark?.end === undefined) break;
      end = mark.end;
    }
    return end;
  }

  /** Puts a mark in its place; the call before it is drawn again, for its end may be another one now. */
  private mark(agentId: string, mark: Mark<End>): void {
    const marks = this.marks.get(agentId) ?? [];
    this.marks.set(agentId, marks);
    putInPlace(marks, mark, seqOf);
    for (let index = firstFrom(marks, mark.seq, seqOf) - 1; index >= 0; index -= 1) {
      const before = marks[index];
      if (before === undefined || before.end !== undefined) continue;
      this.touch(before.seq);
      return;
    }
  }
}
