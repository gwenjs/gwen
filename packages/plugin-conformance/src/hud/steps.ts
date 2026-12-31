/** The steps of the HUD page, by name. */

/** One caller of `useHudText`, made in the order of its step. */
export interface Text {
  readonly corner: "top-left" | "top-right";
  /** The `set` calls, in order. Display frames pass before each one after the first. */
  readonly sets: readonly string[];
  /** Else a name of its own. */
  readonly name?: string;
}

const left = (...sets: string[]): Text => ({ corner: "top-left", sets });
const right = (...sets: string[]): Text => ({ corner: "top-right", sets });
const score = (text: string): Text => ({ ...left(text), name: "score" });

const FIRST = "HHHH";
const NEXT = "EXTRA LIVES";

export const STEPS = {
  none: [],
  left: [left(FIRST)],
  right: [right(FIRST)],
  "left-two": [left(FIRST), left(NEXT)],
  "right-two": [right(FIRST), right(NEXT)],
  "same-name": [score(FIRST), score(NEXT)],
  "never-set": [left(), left(FIRST)],
  emptied: [left(NEXT, ""), left(FIRST)],
  "set-again": [left(NEXT, FIRST)],
} satisfies Record<string, readonly Text[]>;

export type Step = keyof typeof STEPS;

export const isStep = (name: string): name is Step => Object.hasOwn(STEPS, name);
