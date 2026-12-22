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
  return extractFences(read(file), file).filter((fence) => fence.language === "ts");
}

function where(fence: Fence): string {
  return `${fence.file}:${fence.line}`;
}

/** Every node of the fence, depth first. */
function nodes(code: string): ts.Node[] {
  const found: ts.Node[] = [];
  const visit = (node: ts.Node): void => {
    found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile("fence.ts", code, ts.ScriptTarget.ES2022, true));
  return found;
}

/** The text of every call of the bare function `name`. */
function callsOf(code: string, name: string): string[] {
  return nodes(code)
    .filter((node) => ts.isCallExpression(node) && node.expression.getText() === name)
    .map((node) => node.getText());
}

/** The keys of the props each `.acquire(` gets: a literal, or a `const` object of the fence. */
function acquireKeys(code: string): string[] {
  const all = nodes(code);
  const objects = new Map<string, ts.ObjectLiteralExpression>();
  for (const node of all) {
    if (!ts.isVariableDeclaration(node) || node.initializer === undefined) continue;
    if (ts.isObjectLiteralExpression(node.initializer)) {
      objects.set(node.name.getText(), node.initializer);
    }
  }
  return all.flatMap((node) => {
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return [];
    if (node.expression.name.text !== "acquire") return [];
    const [first] = node.arguments;
    if (first === undefined) return [];
    const object = ts.isObjectLiteralExpression(first) ? first : objects.get(first.getText());
    return object?.properties.map((property) => property.name?.getText() ?? "") ?? [];
  });
}

const RULES = {
  [EN]: [
    "1. `init` runs again.",
    "2. The prefab rows the slot still holds are reset: component defaults, prefab defaults, then `init`.",
    "3. `onReset` sees the new pose: the `set.at` pose, under the place.",
    "4. The 2D local scale is 1, or the scale of the place.",
    "Three exceptions:",
    "- A field with no default, on a component `init` does not write, keeps its last value.",
    "- A prefab component removed during the previous life stays absent.",
    "- Without `set.at` and without a place, the pose stays.",
  ],
  [FR]: [
    "1. `init` s'exécute de nouveau.",
    "2. Les lignes du prefab que le slot porte encore sont réinitialisées : défauts des composants, défauts du prefab, puis `init`.",
    "3. `onReset` voit la nouvelle pose : celle de `set.at`, sous l'emplacement.",
    "4. L'échelle locale 2D vaut 1, ou celle de l'emplacement.",
    "Trois exceptions :",
    "- Un champ sans défaut, sur un composant que `init` n'écrit pas, garde sa dernière valeur.",
    "- Un composant du prefab retiré pendant la vie précédente reste absent.",
    "- Sans `set.at` et sans emplacement, la pose reste.",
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

it("pool fences take the pose from the place", () => {
  const fences = POOL.flatMap(tsFences);
  expect(fences.filter((fence) => POSE_WRITE.test(fence.code)).map(where)).toEqual([]);
  expect(
    fences.filter((fence) => acquireKeys(fence.code).some((key) => /^[xy]$/.test(key))).map(where),
  ).toEqual([]);

  const lifecycle = fences.filter((fence) => callsOf(fence.code, "onStart").length > 0);
  expect(lifecycle.map((fence) => fence.file)).toEqual([...POOL]);
  for (const fence of lifecycle) {
    expect(fence.code, where(fence)).toMatch(/init:[\s\S]*set\(Velocity,/);
    const hooks = [...callsOf(fence.code, "onStart"), ...callsOf(fence.code, "onReset")];
    expect(
      hooks.filter((hook) => /props|newProps|velocity\.v[xy]\s*=|set\(/i.test(hook)),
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
    expect(
      missing([[file, code, ["row.speed = ", "row.damage = ", "acquire(shot, place)"]]]),
    ).toEqual([]);
    expect(acquireKeys(code), file).toEqual(["speed", "damage"]);
  }
});

const REUSE = /\bon(Reset|Release)\(|\buseDynamicBody\(|\.acquire\(\s*[^)\s]/;

it("pool reuse fences are tagged and compile", () => {
  const reuse = POOL.flatMap(tsFences).filter((fence) => REUSE.test(fence.code));
  expect(reuse.length).toBeGreaterThan(0);
  expect(reuse.filter((fence) => fence.tag !== "check" && fence.tag !== "run").map(where)).toEqual(
    [],
  );
  expect(checkFences(reuse).map((failure) => failure.message)).toEqual([]);
  expect(tsFences(FR).map((fence) => fence.tag)).toEqual(tsFences(EN).map((fence) => fence.tag));
});

it("layout run fence reads the place over set.at", async () => {
  for (const file of LAYOUTS) {
    const fences = tsFences(file).filter((fence) => fence.code.includes("set.at(10, 20, 0.5)"));
    expect(
      fences.map((fence) => fence.tag),
      file,
    ).toEqual(["run"]);
    for (const fence of fences) {
      expect(
        missing([
          [
            file,
            fence.code,
            [
              "placeActor(",
              "at: [30, 40]",
              "useTransform()",
              "assert.deepEqual(seen, [30, 40, 0.5])",
            ],
          ],
        ]),
      ).toEqual([]);
      await runSnippet(fence.code, fence.file, fence.line);
    }
  }
});

it("layouts pages give the chunked load pose", () => {
  const [en, fr] = LAYOUTS;
  expect(
    missing([
      [
        en,
        flat(read(en)),
        ["With `chunkSize`, the pose is written when the entity spawns, before its factory."],
      ],
      [
        fr,
        flat(read(fr)),
        ["Avec `chunkSize`, la pose est écrite quand l'entité spawne, avant sa factory."],
      ],
    ]),
  ).toEqual([]);
});
