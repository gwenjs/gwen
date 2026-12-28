/** The 2D guide reads `dt` and jumps up, and the cameras page points to `follow`. EN and FR. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const page = (path: string) =>
  readFileSync(new URL(`../../../docs/${path}.md`, import.meta.url), "utf8");

const GUIDES = ["physics/physics2d-composables", "fr/physics/physics2d-composables"];

const FOLLOW = [
  [
    "essentials/cameras",
    "To follow an entity, call `follow` on the handle of `@gwenjs/camera2d` or `@gwenjs/camera3d`. `@gwenjs/camera3d` has `followThirdPerson` too.",
  ],
  [
    "fr/essentials/cameras",
    "Pour suivre une entité, appelez `follow` sur la poignée de `@gwenjs/camera2d` ou de `@gwenjs/camera3d`. `@gwenjs/camera3d` a aussi `followThirdPerson`.",
  ],
] as const;

describe("the pages of a hero", () => {
  it("the 2D guide reads dt and jumps up", () => {
    for (const file of GUIDES) {
      const text = page(file);
      // `onUpdate` passes a number: a callback that takes it apart throws at its first frame.
      expect(text, file).not.toMatch(/onUpdate\(\s*\(\s*\{/);
      expect(text, file).toContain("onUpdate((dt) =>");
      // +Y is down: a jump is an impulse to -Y.
      expect(text, file).not.toContain("applyImpulse(0, 500)");
      expect(text, file).toContain("body.applyImpulse(0, -500)");
    }
  });

  it("the cameras page points to follow", () => {
    for (const [file, sentence] of FOLLOW) expect(page(file), file).toContain(sentence);
  });
});
