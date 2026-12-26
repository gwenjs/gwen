import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** For each page, the claims it does not say. A missing page says nothing. */
function unsaid(claims: Readonly<Record<string, readonly string[]>>): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(claims).map(([file, expected]) => {
      let text = "";
      try {
        text = readFileSync(path.join(repoRoot, file), "utf8");
      } catch {
        // Fails on the assertion, not on the read.
      }
      return [file, expected.filter((claim) => !text.includes(claim))];
    }),
  );
}

const none = (claims: Readonly<Record<string, readonly string[]>>): Record<string, string[]> =>
  Object.fromEntries(Object.keys(claims).map((file) => [file, []]));

const NAMES = ["readCameraPose", "`CameraPose`"] as const;
const LISTING: Readonly<Record<string, readonly string[]>> = {
  "packages/renderer-core/README.md": NAMES,
  "docs/api/renderer-core.md": [...NAMES, "The next call reuses the tuple."],
  "docs/fr/api/renderer-core.md": [...NAMES, "L'appel suivant réutilise le tuple."],
};

const CUT: Readonly<Record<string, readonly string[]>> = {
  "docs/essentials/cameras.md": [
    "A camera is drawn between its last two fixed steps, so at most one step late.",
    "more than a quarter of the view in one step",
    "So is a new camera, or a switch to another camera of the viewport.",
  ],
  "docs/fr/essentials/cameras.md": [
    "Une caméra est dessinée entre ses deux derniers pas fixes, donc avec au plus un pas de retard.",
    "plus d'un quart de la vue en un pas",
    "De même pour une nouvelle caméra, ou un passage à une autre caméra du viewport.",
  ],
  "docs/api/renderer-core.md": [
    "more than a quarter of the view in one step",
    "With `pixelPerfect: true`, the drawn x and y are whole numbers.",
  ],
  "docs/fr/api/renderer-core.md": [
    "plus d'un quart de la vue en un pas",
    "Avec `pixelPerfect: true`, les x et y dessinés sont des nombres entiers.",
  ],
};

describe("the camera cut pages", () => {
  it("the pages list readCameraPose", () => {
    expect(unsaid(LISTING)).toEqual(none(LISTING));
  });

  it("the pages state the cut", () => {
    expect(unsaid(CUT)).toEqual(none(CUT));
  });
});
