/** What `checkBackdrop` keeps of each step: a finding, that an error of the renderer replaces. */
import type { DrawingTarget } from "../drawing.js";
import type { ConformanceFinding } from "../types.js";
import { STEPS, isStep, type Step } from "./steps.js";

/** `gives` makes the finding of an error. */
export function stepFindings(
  target: Pick<DrawingTarget, "evaluate">,
  gives: (step: Step, error: string) => ConformanceFinding,
) {
  const found = new Map<Step, ConformanceFinding>();
  // The steps whose finding is an error.
  const failed = new Set<Step>();
  /** Reads the errors not read yet: the first one of each step. `end`: the last step leaves first. */
  const hear = async (end = false): Promise<void> => {
    const said = await target.evaluate(`globalThis.__gwenBackdropError?.(${end}) ?? []`);
    const lines: readonly unknown[] = Array.isArray(said) ? said : [];
    for (const line of lines) {
      const [step = "", ...words] = String(line).split(" ");
      if (!isStep(step) || failed.has(step)) continue;
      found.set(step, gives(step, words.join(" ")));
      failed.add(step);
    }
  };
  const inOrder = (): ConformanceFinding[] =>
    Object.keys(STEPS)
      .filter(isStep)
      .flatMap((step) => found.get(step) ?? []);
  return { found, failed, hear, inOrder };
}
