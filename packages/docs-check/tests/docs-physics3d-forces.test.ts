import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

/** The phrases of `wanted` that `text` does not hold. */
function missing(text: string, wanted: readonly string[]): string[] {
  return wanted.filter((phrase) => !text.includes(phrase));
}

/** The JSDoc of one method of the service, on one line. */
function jsdocOf(method: string): string {
  const source = read("packages/physics3d/src/types/api.ts");
  const at = source.indexOf(`\n  ${method}(entityId`);
  expect(at, method).toBeGreaterThanOrEqual(0);
  const start = source.lastIndexOf("/**", at);
  return source
    .slice(start, at)
    .split("\n")
    .map((line) => line.replace(/^\s*(\/\*\*|\*\/|\*)\s?/, ""))
    .join(" ");
}

/** The rows the table of the API page holds for the force and torque calls. */
function tableRows(page: string): string[] {
  return ["addForce", "addTorque", "addForceAtPoint", "applyTorque"].filter(
    (method) => !page.includes(`\n| \`${method}\` |`),
  );
}

describe("physics3d force and torque docs", () => {
  it("a service push holds one step", () => {
    const en = read("docs/api/physics3d.md");
    const fr = read("docs/fr/api/physics3d.md");
    const jsdoc = (method: string, composables: readonly string[]) =>
      missing(jsdocOf(method), [
        "one physics step",
        "zero, one or several",
        "`onUpdate`",
        "wakes",
        "disabled",
        ...composables,
      ]);

    expect({
      en: missing(en, [
        "holds for one physics step",
        "A frame runs zero, one or several steps.",
        "call the composable `applyForce` or `applyTorque` in `onUpdate`",
        "A sleeping body wakes. A disabled body takes none.",
      ]),
      fr: missing(fr, [
        "tient un seul pas physique",
        "Une frame exécute zéro, un ou plusieurs pas.",
        "appelez `applyForce` ou `applyTorque` du composable dans `onUpdate`",
        "Un corps endormi se réveille. Un corps désactivé n'en reçoit aucun.",
      ]),
      enRows: tableRows(en),
      frRows: tableRows(fr),
      addForce: jsdoc("addForce", ["`applyForce`"]),
      addTorque: jsdoc("addTorque", ["`applyTorque`"]),
      addForceAtPoint: jsdoc("addForceAtPoint", ["`applyForce`", "`applyTorque`"]),
      applyTorque: jsdoc("applyTorque", ["`applyTorque`"]),
    }).toEqual({
      en: [],
      fr: [],
      enRows: [],
      frRows: [],
      addForce: [],
      addTorque: [],
      addForceAtPoint: [],
      applyTorque: [],
    });
  });

  it("applyTorque is called in onUpdate", () => {
    /** The line of the handle method list. */
    const bullet = (file: string) =>
      read(file)
        .split("\n")
        .find((line) => line.startsWith("- `applyTorque(tx, ty, tz): void`")) ?? "";

    expect({
      en: missing(bullet("docs/physics/physics3d-composables.md"), [
        "N·m",
        "Call it in `onUpdate`",
        "torque × dt of that update",
      ]),
      fr: missing(bullet("docs/fr/physics/physics3d-composables.md"), [
        "N·m",
        "L'appeler dans `onUpdate`",
        "couple × dt de cette mise à jour",
      ]),
    }).toEqual({ en: [], fr: [] });
  });
});
