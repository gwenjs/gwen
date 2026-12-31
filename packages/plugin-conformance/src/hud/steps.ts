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

export const FIRST = "HHHH";
export const NEXT = "EXTRA LIVES";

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
  // The life of a text. In some of these steps another owner asks first: its text is on top.
  turned: [left(NEXT), left(FIRST)],
  "left-gone": [left(FIRST)],
  asleep: [left(FIRST)],
  woken: [left(FIRST)],
  released: [left(FIRST)],
  reused: [left(FIRST)],
  covered: [left(FIRST)],
  split: [left(FIRST)],
  "split-gone": [left(FIRST)],
  // The written text: in each pair, the same words with and without what is read.
  letter: [left("x")],
  tags: [left("<b>x</b>")],
  space: [left("a b")],
  spaces: [left("a    b")],
  line: [left("H")],
  lines: [left("H\nH")],
  word: [left("wave")],
  // 500 characters: wider than the screen.
  words: [left(Array.from({ length: 100 }, () => "wave").join(" "))],
  // Last: the callers of the system and of the scene stay once they were given a text.
  system: [],
  scene: [],
} satisfies Record<string, readonly Text[]>;

export type Step = keyof typeof STEPS;

export const isStep = (name: string): name is Step => Object.hasOwn(STEPS, name);
