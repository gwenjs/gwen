/** A level with one flat block. The build stops at the `0` of its height. */
import { defineScene } from "@gwenjs/core/scene";
import { block } from "block-kit";

export const Level = defineScene("Level", () => {
  // The floor, then the step the hero lands on.
  block({ w: 16, h: 2 });
  // Flat on purpose: a block with no height.
  const stepThatTheHeroLandsOn = block({ w: 4, h: 0 });
  void stepThatTheHeroLandsOn;
});
