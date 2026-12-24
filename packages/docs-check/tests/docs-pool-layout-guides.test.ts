/** @file The pool and layouts guides: a reuse is a fresh spawn, the pose comes from the place. EN and FR. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";
import { runSnippet } from "../src/run.js";
import { checkFences } from "../src/snippets.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const POOL = ["docs/advanced/actor-pool.md", "docs/fr/advanced/actor-pool.md"] as const;
const LAYOUTS = ["docs/essentials/layouts.md", "docs/fr/essentials/layouts.md"] as const;
const [EN, FR] = POOL;

function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

/** The text under `heading`, up to the next `## `, on one line. Empty when absent. */
function section(file: string, heading: string): string {
  const lines = read(file).split(/\r?\n/);
  const start = lines.indexOf(heading);
  if (start < 0) return "";
  const end = lines.findIndex((line, index) => index > start && line.startsWith("## "));
  return flat(lines.slice(start, end < 0 ? undefined : end).join("\n"));
}

function flat(text: string): string {
  return text.replace(/\s+/g, " ");
}

/** The `[file, part]` pairs whose text does not hold the part. */
function missing(wanted: readonly (readonly [string, string, readonly string[]])[]): string[] {
  return wanted.flatMap(([file, text, parts]) =>
    parts.filter((part) => !text.includes(part)).map((part) => `${file}: ${part}`),
  );
}

function tsFences(file: string): Fence[] {
  return extractFences(read(file), file).filter(
    (fence) => fence.language === "ts" || fence.language === "typescript",
  );
}

function where(fence: Fence): string {
  return `${fence.file}:${fence.line}`;
}

const RULES = {
  [EN]: [
    "1. `init` runs again.",
    "2. The prefab rows the slot still holds are reset: component defaults, prefab defaults, then `init`.",
    "3. `onReset` sees the new pose: the `set.at` pose, under the place.",
    "4. The 2D local scale is 1, or the scale of the place.",
    "Two exceptions:",
    "- A field with no default, on a component `init` does not write, keeps its last value.",
    "- A prefab component removed during the previous life stays absent.",
  ],
  [FR]: [
    "1. `init` s'exécute de nouveau.",
    "2. Les lignes du prefab que le slot porte encore sont réinitialisées : défauts des composants, défauts du prefab, puis `init`.",
    "3. `onReset` voit la nouvelle pose : celle de `set.at`, sous l'emplacement.",
    "4. L'échelle locale 2D vaut 1, ou celle de l'emplacement.",
    "Deux exceptions :",
    "- Un champ sans défaut, sur un composant que `init` n'écrit pas, garde sa dernière valeur.",
    "- Un composant du prefab retiré pendant la vie précédente reste absent.",
  ],
};

it("pool pages list the four reuse rules", () => {
  expect(
    missing([
      [EN, section(EN, "## Actor Lifecycle with a Pool"), RULES[EN]],
      [FR, section(FR, "## Cycle de vie d'un acteur dans un pool"), RULES[FR]],
    ]),
  ).toEqual([]);
});

const NO_POSE = {
  [EN]: [
    "With no `set.at`, no `set.at3d` and no `at` or `rotation` in the place, the 2D and 3D nodes of the slot go back to the origin, unrotated. The 3D scale stays.",
    "A pose the factory set itself does not come back: use `set.at` or `onReset`.",
  ],
  [FR]: [
    "Sans `set.at`, sans `set.at3d` et sans `at` ni `rotation` dans l'emplacement, les nœuds 2D et 3D du slot reviennent à l'origine, sans rotation. L'échelle 3D reste.",
    "Une pose posée par la factory ne revient pas : utilisez `set.at` ou `onReset`.",
  ],
};

it("pool pages say a factory pose does not come back", () => {
  expect(
    missing([
      [EN, section(EN, "## Actor Lifecycle with a Pool"), NO_POSE[EN]],
      [FR, section(FR, "## Cycle de vie d'un acteur dans un pool"), NO_POSE[FR]],
    ]),
  ).toEqual([]);
});

it("pool pages give the fix of a removed component", () => {
  const table = read("packages/core/errors.table.json");
  const fixes = [
    [
      EN,
      "In a pool, do not remove prefab components from a pooled actor, or write this component in `onReset` after adding it back.",
    ],
    [
      FR,
      "Dans un pool, ne retirez pas les composants du prefab d'un acteur du pool, ou écrivez ce composant dans `onReset` après l'avoir rajouté.",
    ],
  ] as const;
  expect(
    missing(
      fixes.flatMap(([file, fix]) => [
        ["errors.table.json", table, [fix]] as const,
        [file, flat(read(file)), [fix]] as const,
      ]),
    ),
  ).toEqual([]);
});

const POSE_WRITE =
  /\b(position|row)\.[xy]\s*=(?!=)|\.(setPosition|setRotation|teleport|translate|rotate)\(/;
/** An `x` or `y` key in a props literal: given to `.acquire(`, or kept in a `const`. */
const XY_PROPS = /(\.acquire\(|const \w+ =)\s*\{([^{}]*,)?\s*[xy]\s*[,:}]/;
const HOOKS = /\bon(Start|Reset)\([\s\S]*?\n\s*\}\)/g;

it("pool fences take the pose from the place", () => {
  const fences = POOL.flatMap(tsFences);
  const posed = fences.filter((fence) => POSE_WRITE.test(fence.code) || XY_PROPS.test(fence.code));
  expect(posed.map(where)).toEqual([]);

  const lifecycle = fences.filter((fence) => fence.code.includes("onStart("));
  expect(lifecycle.map((fence) => fence.file)).toEqual([...POOL]);
  for (const fence of lifecycle) {
    expect(fence.code, where(fence)).toMatch(/init:[\s\S]*set\(Velocity,/);
    const hooks = fence.code.match(HOOKS) ?? [];
    expect(
      hooks.filter((hook) => /props|velocity\.v[xy]\s*=|\bset\(/i.test(hook)),
      where(fence),
    ).toEqual([]);
  }
});

it("pool pages say where a body starts", () => {
  expect(
    missing([
      [
        EN,
        section(EN, "## Physics Integration"),
        [
          "A body starts at the place of the `acquire()`, at rest. Three exceptions:",
          "- `initialPosition` of the body replaces the position and the rotation of the place.",
          "- `initialRotation` of the body replaces the rotation of the place.",
          "- A 3D dynamic body starts with its initial velocity options, when it has some.",
        ],
      ],
      [
        FR,
        section(FR, "## Intégration physique"),
        [
          "Un corps démarre à l'emplacement de l'`acquire()`, au repos. Trois exceptions :",
          "- `initialPosition` du corps remplace la position et la rotation de l'emplacement.",
          "- `initialRotation` du corps remplace la rotation de l'emplacement.",
          "- Un corps dynamique 3D démarre avec ses options de vitesse initiale, quand il en a.",
        ],
      ],
    ]),
  ).toEqual([]);
});

it("pool pages join set.row and a reused place", () => {
  for (const file of POOL) {
    const rows = tsFences(file).filter((fence) => fence.code.includes("set.row("));
    expect(
      rows.map((fence) => fence.tag),
      file,
    ).toEqual(["check"]);
    const code = rows.map((fence) => fence.code).join("\n");
    expect(code.split("const shot = ").length - 1, file).toBe(1);
    expect(code.split("const place = ").length - 1, file).toBe(1);
    const parts = ["const shot = { speed: 800, damage: 1 }", "shot.damage = ", "row.speed = "];
    expect(missing([[file, code, [...parts, "row.damage = ", "acquire(shot, place)"]]])).toEqual(
      [],
    );
  }
});

it("pool pages tag every ts fence and run every run fence", async () => {
  const fences = POOL.flatMap(tsFences);
  expect(fences.filter((fence) => fence.tag !== "check" && fence.tag !== "run").map(where)).toEqual(
    [],
  );
  expect(tsFences(FR).map((fence) => fence.tag)).toEqual(tsFences(EN).map((fence) => fence.tag));
  for (const fence of fences.filter((fence) => fence.tag === "run")) {
    await runSnippet(fence.code, fence.file, fence.line);
  }
});

/** The type escape a node writes: `any`, `as` or `<T>x` other than `as const`, or `!`. */
function escapeOf(node: ts.Node): string | undefined {
  if (node.kind === ts.SyntaxKind.AnyKeyword) return "any";
  if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) {
    return node.type.getText() === "const" ? undefined : "as";
  }
  if (ts.isNonNullExpression(node)) return "!";
  if (ts.isVariableDeclaration(node) || ts.isPropertyDeclaration(node)) {
    return node.exclamationToken ? "!" : undefined;
  }
  return undefined;
}

/** The type escapes of one fence, comment directives included. */
function escapes(fence: Fence): string[] {
  const found = [...fence.code.matchAll(/@ts-(expect-error|ignore)/g)].map((match) => match[0]);
  const visit = (node: ts.Node): void => {
    const escape = escapeOf(node);
    if (escape !== undefined) found.push(escape);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile("fence.ts", fence.code, ts.ScriptTarget.ES2022, true));
  return found.map((escape) => `${where(fence)}: ${escape}`);
}

it("pool pages compile every ts fence with no type escape", () => {
  // An untagged fence is checked too: a missing tag cannot hide a broken example.
  const fences = POOL.flatMap(tsFences).map((fence): Fence => {
    return fence.tag === "run" ? fence : { ...fence, tag: "check" };
  });
  expect(fences.length).toBeGreaterThan(0);
  expect(checkFences(fences).map((failure) => failure.message)).toEqual([]);
  expect(fences.flatMap(escapes)).toEqual([]);
});

it("pool pages prove the self-release pair", () => {
  for (const file of POOL) {
    const fences = tsFences(file).filter(
      (fence) => fence.code.includes("defineActor(") && fence.code.includes(".release("),
    );
    expect(
      fences.map((fence) => fence.tag === "check" || fence.tag === "run"),
      file,
    ).toEqual([true]);
    expect(checkFences(fences).map((failure) => failure.message)).toEqual([]);
    const code = fences.map((fence) => fence.code).join("\n");
    const parts = ["defineActorPool(", "useActorPool(", "useSelf()", ".acquire(", "useTransform("];
    expect(missing([[file, code, [...parts, ".world.y"]]])).toEqual([]);
    expect(code, file).not.toContain("useComponent(");
  }
});

it("layout run fence reads the place over set.at", async () => {
  for (const file of LAYOUTS) {
    const fences = tsFences(file).filter((fence) => fence.code.includes("set.at(10, 20, 0.5)"));
    expect(
      fences.map((fence) => fence.tag),
      file,
    ).toEqual(["run"]);
    for (const fence of fences) {
      const parts = ["placeActor(", "at: [30, 40]", "useTransform()", "(seen, [30, 40, 0.5])"];
      expect(missing([[file, fence.code, parts]])).toEqual([]);
      await runSnippet(fence.code, fence.file, fence.line);
    }
  }
});

it("layouts pages give the chunked load pose", () => {
  const [en, fr] = LAYOUTS;
  const wanted = [
    [en, "With `chunkSize`, the pose is written when the entity spawns, before its factory."],
    [fr, "Avec `chunkSize`, la pose est écrite quand l'entité spawne, avant sa factory."],
  ] as const;
  const pages = wanted.map(([file, line]) => [file, flat(read(file)), [line]] as const);
  expect(missing(pages)).toEqual([]);
});
