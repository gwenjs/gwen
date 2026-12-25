/** The 3D pages say what the box, sphere and capsule composables do on the actor body. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const WORDS = {
  en: {
    oneWay:
      "`oneWay?: boolean` — A one-way platform holds bodies on its upper side only, the side against gravity. A turned platform turns that side. The angle of the other body does not matter.",
    order: "in any order",
    lone: "Alone, a shape makes a static body",
    bodyFirst:
      "still need the body first. With a body composable, call it before any of them. Only an actor with no body composable can call them after its first box, sphere or capsule.",
    total: "2D capsule takes the total height",
  },
  fr: {
    oneWay:
      "`oneWay?: boolean` — Une plateforme à sens unique ne retient les corps que par le dessus, le côté opposé à la gravité. Si la plateforme est tournée, ce côté tourne avec elle. L'angle de l'autre corps ne compte pas.",
    order: "n'importe quel ordre",
    lone: "Seule, une forme crée un corps statique",
    bodyFirst:
      "demandent encore le corps d'abord. Avec un composable de corps, appelez-le avant chacun d'eux. Seul un acteur sans composable de corps peut les appeler après sa première boîte, sphère ou capsule.",
    total: "capsule 2D prend la hauteur totale",
  },
};

const GONE = [
  "accepted and not applied",
  "accepté et n'est pas appliqué",
  "no effect on the colliders",
  "No effect on the colliders",
  "have no effect on the colliders",
  "sans effet sur les colliders",
  "Sans effet sur les colliders",
  "n'ont pas d'effet sur les colliders",
  "n'a d'effet sur les colliders",
];

/** The text of each page from the capsule heading to the next one. */
const PAGES = [
  { page: "physics/physics3d-composables.md", start: /^\*\*Capsule.*$/m },
  { page: "api/physics3d.md", start: /^#### useCapsuleCollider\(options\)$/m },
].flatMap(({ page, start }) => [
  { file: `docs/${page}`, lang: "en" as const, start },
  { file: `docs/fr/${page}`, lang: "fr" as const, start },
]);

const SOURCE = "packages/physics3d/src/composables/use-static-body.ts";

const read = (file: string) => readFileSync(path.join(repoRoot, file), "utf8");

const capsuleSection = (page: string, start: RegExp) => {
  const rest = page.split(start)[1] ?? "";
  return rest.split(/^(?:\*\*|#)/m)[0] ?? "";
};

/** The members of the handle of a box, sphere or capsule. */
const HANDLE = ["`colliderId`", "`isSensor`", "`enabled`", "`setMaterial`", "`remove()`"];

/** The paragraph of the API page that names the three handle types. */
const handleParagraph = (page: string) =>
  page.split("\n").find((line) => line.includes("`CapsuleColliderHandle`")) ?? "";

describe("3D pages of the round shapes", () => {
  it("round shape pages", () => {
    const wrong = PAGES.flatMap(({ file, lang, start }) => {
      const page = read(file);
      const { total, ...anywhere } = WORDS[lang];
      const missing = [...Object.values(anywhere), "`sensor", "`axis", "`height"].filter(
        (words) => !page.includes(words),
      );
      if (!capsuleSection(page, start).includes(total)) missing.push(`in the capsule: ${total}`);
      if (file.includes("/api/")) {
        const line = handleParagraph(page);
        missing.push(...HANDLE.filter((member) => !line.includes(member)));
        if (line.includes("ColliderHandle3D")) missing.push("handles other than ColliderHandle3D");
        const others = /convex.*mesh.*heightfield.*`ColliderHandle3D`|`ColliderHandle3D`.*convex/i;
        if (!others.test(page)) missing.push("ColliderHandle3D of convex, mesh, heightfield");
      }
      const stale = GONE.filter((words) => page.includes(words));
      return [...missing.map((w) => `${file} lacks ${w}`), ...stale.map((w) => `${file}: ${w}`)];
    });
    const source = read(SOURCE).replace(/\n\s*\*\s?/g, " ");
    wrong.push(...GONE.filter((words) => source.includes(words)).map((w) => `${SOURCE}: ${w}`));
    expect(wrong).toEqual([]);
  });
});
