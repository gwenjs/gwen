/**
 * @file The camera pages say that the zoom is drawn between two steps, and the `useTransform`
 * example does not place an HTML element by hand at each fixed step.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const read = (file: string): string => readFileSync(path.join(repoRoot, file), "utf8");

const TUPLE = "type CameraPose = readonly [number, number, number, number, number, number, number]";

const PAGES: Readonly<Record<string, readonly string[]>> = {
  "docs/essentials/cameras.md": [
    "The zoom of an orthographic camera is drawn between these two steps too",
    "A cut takes the new zoom at once.",
    "divided by the zoom of the new step",
    "x and y stay whole numbers while the zoom blends, so a held point may be off by up to half a world unit",
  ],
  "docs/fr/essentials/cameras.md": [
    "Le zoom d'une caméra orthographique est lui aussi dessiné entre ces deux pas",
    "Une coupure prend le nouveau zoom tout de suite.",
    "divisés par le zoom du nouveau pas",
    "les x et y restent entiers pendant que le zoom s'interpole : un point tenu peut alors s'écarter d'une demi-unité monde au plus",
  ],
  "docs/api/renderer-core.md": [
    "The zoom of an orthographic camera is blended too",
    "`z0 / (1 + (z0 / z1 - 1) * alpha)`",
    "A cut takes the new zoom at once.",
    "divided by the `zoom` of the new step",
    "The zoom is never rounded, so while it blends a held point may be off by up to half a world unit.",
    TUPLE,
    "Its 7th value is the drawn zoom, 1 for a perspective camera.",
  ],
  "docs/fr/api/renderer-core.md": [
    "Le zoom d'une caméra orthographique est lui aussi interpolé",
    "`z0 / (1 + (z0 / z1 - 1) * alpha)`",
    "Une coupure prend le nouveau zoom tout de suite.",
    "divisés par le `zoom` du nouveau pas",
    "Le zoom n'est jamais arrondi : pendant qu'il s'interpole, un point tenu peut s'écarter d'une demi-unité monde au plus.",
    TUPLE,
    "Sa 7e valeur est le zoom dessiné, 1 pour une caméra perspective.",
  ],
  "packages/renderer-core/README.md": ["then the drawn zoom (1 for a perspective camera)"],
};

describe("the camera zoom pages", () => {
  it("the pages state the drawn zoom", () => {
    const unsaid = Object.entries(PAGES).map(([file, claims]) => {
      const text = read(file);
      return [file, claims.filter((claim) => !text.includes(claim))];
    });
    expect(unsaid).toEqual(Object.keys(PAGES).map((file) => [file, []]));
  });

  it("the useTransform example follows", () => {
    const source = read("packages/core/src/actor/runtime/use-transform.ts");
    const example = source.slice(0, source.indexOf("\nimport "));
    const follow = example.indexOf("html.follow(id)");
    expect({
      // Once, in the factory: before the `onUpdate` of the example.
      follows: follow !== -1 && follow < example.lastIndexOf("onUpdate((dt)"),
      byHand: example.includes("syncWorldPosition"),
    }).toEqual({ follows: true, byHand: false });
  });
});
