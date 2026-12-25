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
      "still need the body first. With a body composable, call it before any of them. Only an actor with no body composable can call them after its first box, sphere, capsule, mesh, convex or compound.",
    total: "2D capsule takes the total height",
  },
  fr: {
    oneWay:
      "`oneWay?: boolean` — Une plateforme à sens unique ne retient les corps que par le dessus, le côté opposé à la gravité. Si la plateforme est tournée, ce côté tourne avec elle. L'angle de l'autre corps ne compte pas.",
    order: "n'importe quel ordre",
    lone: "Seule, une forme crée un corps statique",
    bodyFirst:
      "demandent encore le corps d'abord. Avec un composable de corps, appelez-le avant chacun d'eux. Seul un acteur sans composable de corps peut les appeler après sa première boîte, sphère, capsule, son premier mesh, convex ou compound.",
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
        if (line.includes("`ColliderHandle3D`"))
          missing.push("handles other than ColliderHandle3D");
        const others = /heightfield.*`ColliderHandle3D`/i;
        if (!others.test(page)) missing.push("ColliderHandle3D of heightfield");
      }
      const stale = GONE.filter((words) => page.includes(words));
      return [...missing.map((w) => `${file} lacks ${w}`), ...stale.map((w) => `${file}: ${w}`)];
    });
    const source = read(SOURCE).replace(/\n\s*\*\s?/g, " ");
    wrong.push(...GONE.filter((words) => source.includes(words)).map((w) => `${SOURCE}: ${w}`));
    expect(wrong).toEqual([]);
  });
});

/** Both go on the actor body: what each page says, and what it must no longer say. */
const HULLS = {
  en: {
    order:
      "A box, a sphere, a capsule, a mesh, a convex and a compound go on the one body of the actor",
    first: "Only heightfield colliders still need the body first.",
    sensor:
      "`useConvexCollider` and each shape of `useCompoundCollider` take `sensor` (was `isSensor`)",
  },
  fr: {
    order:
      "Une boîte, une sphère, une capsule, un mesh, un convex et un compound vont sur l'unique corps",
    first: "Seuls les colliders heightfield demandent encore le corps d'abord.",
    sensor:
      "`useConvexCollider` et chaque forme de `useCompoundCollider` prennent `sensor` (`isSensor` avant)",
  },
};

const STALE = [
  "Convex, compound, mesh and heightfield",
  "convex, compound, mesh et heightfield",
  "**Convex** accepts `isSensor`",
  "**Convexe** accepte `isSensor`",
  "offset and `isSensor`",
  "décalage et son `isSensor`",
];

/** The text of an API page under `heading`, up to the next heading. */
const section = (page: string, heading: string) =>
  (page.split(`#### ${heading}(`)[1] ?? "").split(/^###/m)[0] ?? "";

describe("3D pages of convex and compound", () => {
  it("convex and compound pages", () => {
    const wrong = PAGES.flatMap(({ file, lang }) => {
      const page = read(file);
      const missing = Object.values(HULLS[lang]).filter((words) => !page.includes(words));
      const found = STALE.filter((words) => page.includes(words));
      if (file.includes("/api/")) {
        const convex = section(page, "useConvexCollider");
        if (!convex.includes("sensor?: boolean")) missing.push("`sensor` of useConvexCollider");
        if (convex.includes("isSensor?: boolean")) found.push("isSensor of useConvexCollider");
      }
      return [...missing.map((w) => `${file} lacks ${w}`), ...found.map((w) => `${file}: ${w}`)];
    });
    expect(wrong).toEqual([]);
  });

  it("no rigid body is reserved", () => {
    const table: { codes: { name: string; reserved?: boolean }[] } = JSON.parse(
      read("packages/physics3d/errors.table.json"),
    );
    const row = table.codes.find((error) => error.name === "NO_RIGID_BODY");
    const sections = ["docs/api/errors.md", "docs/fr/api/errors.md"].map(
      (file) => read(file).split("{#physics3d-no-rigid-body}")[1]?.split("###")[0]?.trim() ?? "",
    );
    expect([row?.reserved, ...sections]).toEqual([
      true,
      "Cause. Nothing throws it: `useCompoundCollider` goes on the actor body in any order. Fix. Nothing to fix: the service `addCompoundCollider` returns `null` with no body.",
      "Cause. Aucun appel ne le lève : `useCompoundCollider` va sur le corps de l'acteur dans n'importe quel ordre. Fix. Rien à corriger : le service `addCompoundCollider` renvoie `null` sans corps.",
    ]);
  });
});

/** The mesh goes on the actor body too: what each page says, and what it must no longer say. */
const MESH = {
  en: {
    order: "A box, a sphere, a capsule, a mesh, a convex and a compound go on the one body",
    first: "Only heightfield colliders still need the body first.",
    sensor: "`useMeshCollider` takes `sensor` (was `isSensor`)",
    ready: "`ready` settles once: it resolves when the mesh is first in the world",
  },
  fr: {
    order: "Une boîte, une sphère, une capsule, un mesh, un convex et un compound vont sur",
    first: "Seuls les colliders heightfield demandent encore le corps d'abord.",
    sensor: "`useMeshCollider` prend `sensor` (`isSensor` avant)",
    ready: "`ready` se règle une seule fois : elle se résout quand le mesh entre dans le monde",
  },
};

/** The members the mesh handle adds to a `BodyCollider`. */
const MESH_HANDLE = ["`BodyCollider`", "`status`", "`ready`", "`abort()`", "`rebuild()`"];

const MESH_STALE = [
  "The mesh and heightfield colliders return",
  "Les colliders mesh et heightfield renvoient",
  "Only mesh and heightfield",
  "Seuls les colliders mesh et heightfield",
  "`offsetZ`, `isSensor`",
];

describe("3D pages of the mesh", () => {
  it("mesh pages", () => {
    const wrong = PAGES.flatMap(({ file, lang }) => {
      const page = read(file);
      const missing = Object.values(MESH[lang]).filter((words) => !page.includes(words));
      const found = MESH_STALE.filter((words) => page.includes(words));
      if (file.includes("/api/")) {
        const call = section(page, "useMeshCollider");
        if (!call.includes("sensor?: boolean")) missing.push("`sensor` of useMeshCollider");
        if (call.includes("isSensor?: boolean")) found.push("isSensor of useMeshCollider");
        const handle = page.split("\n").find((line) => /`MeshColliderHandle3D`/.test(line)) ?? "";
        missing.push(...MESH_HANDLE.filter((member) => !handle.includes(member)));
      }
      return [...missing.map((w) => `${file} lacks ${w}`), ...found.map((w) => `${file}: ${w}`)];
    });
    expect(wrong).toEqual([]);
  });
});

/** The heightfield goes on the actor body too: the last shape of the 3D table. */
const FIELD = {
  en: [
    "A heightfield does the same.",
    "The `colliderId` of a shape is its index in the actor.",
    "`useHeightfieldCollider` returns a `HeightfieldColliderHandle3D`: a `BodyCollider` with `update()`",
    "the heightfield included",
  ],
  fr: [
    "Un heightfield fait de même.",
    "Le `colliderId` d'une forme est son index dans l'acteur.",
    "`useHeightfieldCollider` renvoie un `HeightfieldColliderHandle3D` : un `BodyCollider` avec `update()`",
    "heightfield compris",
  ],
};

const FIELD_STALE = [
  "body first",
  "le corps d'abord",
  "65536",
  "but the heightfield",
  "sauf le heightfield",
  "heightfield collider returns a `ColliderHandle3D`",
  "collider heightfield renvoie un `ColliderHandle3D`",
  "mesh, convex and compound",
  "du mesh, du convex et du compound",
  "No effect on the other shapes",
  "Aucune action sur les autres formes",
];

/** One example holds several shapes, the heightfield among them, and no body composable. */
const loneExample = (page: string) =>
  [...page.matchAll(/^```ts.*\n([\s\S]*?)^```$/gm)].some(
    ([, code = ""]) =>
      code.includes("useHeightfieldCollider(") &&
      code.includes("useBoxCollider(") &&
      !/use(Static|Dynamic|Kinematic)Body/.test(code),
  );

describe("3D pages of the heightfield", () => {
  it("heightfield pages", () => {
    const wrong = PAGES.flatMap(({ file, lang }) => {
      const page = read(file);
      const missing = FIELD[lang].filter((words) => !page.includes(words));
      if (!loneExample(page)) missing.push("an example of several shapes with no body composable");
      const found = FIELD_STALE.filter((words) => page.includes(words));
      return [...missing.map((w) => `${file} lacks ${w}`), ...found.map((w) => `${file}: ${w}`)];
    });
    expect(wrong).toEqual([]);
  });

  it("invalid collider page", () => {
    const sections = ["docs/api/errors.md", "docs/fr/api/errors.md"].map(
      (file) =>
        read(file).split("{#physics3d-invalid-collider}")[1]?.split("###")[0]?.trim() ?? "",
    );
    expect(sections).toEqual([
      "Cause. A collider size, radius, material number, shape kind, or skin width was refused. Fix. Pass a finite accepted value.",
      "Cause. Une taille, un rayon, un nombre de matériau, un genre de forme ou une largeur de peau a été refusé. Fix. Passez une valeur finie acceptée.",
    ]);
  });
});
