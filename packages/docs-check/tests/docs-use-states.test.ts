/** @file `useStates()` in the actors page and the core API, EN and FR. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { extractFences } from "../src/fences.js";
import { checkFences } from "../src/snippets.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const LANGS = [
  {
    root: "docs",
    level: "####",
    heading: "## Several behaviours",
    listed: /^\*\*Exports.*`useStates`/m,
    rules: [
      "Only the current state updates",
      "(a `useTimer`, for example) ends at `exit`",
      "in `enter` or `exit` waits for the next update",
      "`go` to the current state does nothing",
      "`exit` also runs at the pool release and when the actor ends",
      "Each pool life starts in the first state, or in the one that `onReset` picks with `go`",
      "in the factory, `play()` it in `enter`, `reset()` it in `exit`",
    ],
  },
  {
    root: "docs/fr",
    level: "###",
    heading: "## Plusieurs comportements",
    listed: /^ {2}useStates,$/m,
    rules: [
      "Seul l'état courant est mis à jour",
      "(un `useTimer`, par exemple) s'arrête à `exit`",
      "dans `enter` ou `exit` attend la mise à jour suivante",
      "`go` vers l'état courant ne fait rien",
      "`exit` s'exécute aussi au retour dans le pool et à la fin de l'acteur",
      "Chaque vie dans le pool commence dans le premier état, ou dans celui que `onReset` choisit avec `go`",
      "dans la factory, `play()` dans `enter`, `reset()` dans `exit`",
    ],
  },
] as const;

function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

/** The text under `heading`, up to the next heading of its level or above. Empty when absent. */
function section(file: string, heading: string): string {
  const lines = read(file).split(/\r?\n/);
  const start = lines.indexOf(heading);
  if (start < 0) return "";
  const next = new RegExp(`^#{2,${heading.indexOf(" ")}} `);
  const end = lines.findIndex((line, index) => index > start && next.test(line));
  return lines.slice(start, end < 0 ? undefined : end).join("\n");
}

it("pages teach useStates", () => {
  const missing: string[] = [];
  const need = (ok: boolean, what: string): void => void (ok || missing.push(what));

  for (const { root, level, heading, listed, rules } of LANGS) {
    const actors = `${root}/essentials/actors.md`;
    const several = section(actors, heading);
    const enemy = extractFences(several, actors).filter((fence) =>
      ["useStates(", "patrol", "chase", ".go(", ".play()", ".reset()"].every((part) =>
        fence.code.includes(part),
      ),
    );
    need(
      enemy.length === 1 && enemy[0]?.tag === "check" && checkFences(enemy).length === 0,
      `${actors}: no checked enemy under "${heading}"`,
    );
    const prose = several.replace(/\s+/g, " ");
    for (const rule of rules) need(prose.includes(rule), `${actors}: no rule "${rule}"`);
    need(/^\| `useStates\(/m.test(read(actors)), `${actors}: no API summary row`);

    const api = `${root}/api/core.md`;
    const own = section(api, `${level} useStates()`);
    need(own.includes("= useStates;"), `${api}: no useStates() section`);
    need(
      read(api).indexOf(`\n${level} useSelf()`) < read(api).indexOf(`\n${level} useStates()`) &&
        read(api).indexOf(`\n${level} useStates()`) <
          read(api).indexOf(`\n${level} tryUseEntityId()`),
      `${api}: useStates() is not after useSelf()`,
    );
    need(listed.test(read(api)), `${api}: useStates is not in the export list`);
  }
  expect(missing).toEqual([]);
}, 120_000);

const REFUSAL = [
  {
    root: "docs",
    heading: "## Several behaviours",
    rules: [
      "(gwen#2343)",
      "`PHYSICS:MADE_IN_STATE`",
      "`enable()` and `disable()` of the body handle",
      "`enabled` of the collider handle",
      "of each of its `colliders`",
      "call `move()` only in the states that need it",
      "`dispose()` it in `exit`",
      "each entry adds one more joint",
      "in 3D the joint stays after a release",
    ],
  },
  {
    root: "docs/fr",
    heading: "## Plusieurs comportements",
    rules: [
      "(gwen#2343)",
      "`PHYSICS:MADE_IN_STATE`",
      "`enable()` et `disable()` du handle du corps",
      "`enabled` du handle du collider",
      "de chacun de ses `colliders`",
      "appelez `move()` seulement dans les états qui en ont besoin",
      "appelez son `dispose()` dans `exit`",
      "chaque entrée ajoute un joint de plus",
      "en 3D le joint reste après un retour dans le pool",
    ],
  },
] as const;

/** The TSDoc of `useJoint`, on one line: it keeps the rule of a joint made in a state. */
const JOINTS = [
  { dim: "physics2d", rules: ["`dispose()` it in `exit`", "each entry adds one more joint"] },
  {
    dim: "physics3d",
    rules: ["`dispose()` it in `exit`", "each entry adds one more joint", "stays after a release"],
  },
] as const;

it("pages say what a state may not make", () => {
  const missing: string[] = [];
  const need = (text: string, rule: string, where: string): void =>
    void (text.includes(rule) || missing.push(`${where}: no "${rule}"`));

  for (const { root, heading, rules } of REFUSAL) {
    const actors = `${root}/essentials/actors.md`;
    const prose = section(actors, heading).replace(/\s+/g, " ");
    for (const rule of rules) need(prose, rule, actors);

    const errors = `${root}/api/errors.md`;
    const entry = section(errors, "### PHYSICS:MADE_IN_STATE {#physics-made-in-state}");
    for (const rule of ["useStates(", "useDynamicBody()", "body.disable()", "body.enable()"])
      need(entry, rule, `${errors} PHYSICS:MADE_IN_STATE`);
  }
  for (const { dim, rules } of JOINTS) {
    const file = `packages/${dim}/src/composables/use-joint.ts`;
    const doc = read(file)
      .replace(/^\s*\*\s?/gm, "")
      .replace(/\s+/g, " ");
    for (const rule of rules) need(doc, rule, file);
  }
  expect(missing).toEqual([]);
});

const PAUSE = [
  {
    root: "docs",
    limit: "does not see a `pause()` of the actor",
    rule: "What the `enter` of a `useStates()` state makes hears the pause as what the factory makes does.",
  },
  {
    root: "docs/fr",
    limit: "elle ne voit pas un `pause()` de l'acteur",
    rule: "Ce que crée l'`enter` d'un état de `useStates()` entend la pause comme ce que crée la factory.",
  },
] as const;

it("pages say a state hears the pause", () => {
  const prose = (file: string): string => read(file).replace(/\s+/g, " ");
  const seen = PAUSE.map(({ root, limit, rule }) => ({
    root,
    limit: prose(`${root}/api/renderer-core.md`).includes(limit),
    rule: prose(`${root}/essentials/actors.md`).includes(rule),
  }));
  expect(seen).toEqual([
    { root: "docs", limit: false, rule: true },
    { root: "docs/fr", limit: false, rule: true },
  ]);
});

/** The composables that make a body or a collider: each one is refused in a state. */
const MAKERS = {
  physics2d: [
    "static-body",
    "dynamic-body",
    "kinematic-body",
    "character-controller",
    "box-collider",
    "sphere-collider",
    "capsule-collider",
    "polygon-collider",
    "polyline-collider",
  ],
  physics3d: [
    "static-body",
    "dynamic-body",
    "kinematic-body",
    "character-controller",
    "box-collider",
    "sphere-collider",
    "capsule-collider",
    "compound-collider",
    "convex-collider",
    "heightfield-collider",
    "mesh-collider",
  ],
} as const;

/** The TSDoc an editor shows: the last one above the first `export function`, on one line. */
function tsdoc(file: string): string {
  const [above = ""] = read(file).split(/^export function /m);
  return above
    .slice(above.lastIndexOf("/**"))
    .replace(/^\s*\*\s?/gm, "")
    .replace(/\s+/g, " ");
}

it("each body and collider composable documents the refusal in a state", () => {
  const tag =
    "@throws {GwenError} `PHYSICS:MADE_IN_STATE` in the `enter` or `exit` of a `useStates()` state.";
  const silent = Object.entries(MAKERS)
    .flatMap(([dim, names]) =>
      names.map((name) => `packages/${dim}/src/composables/use-${name}.ts`),
    )
    .filter((file) => !tsdoc(file).includes(tag));
  expect(silent).toEqual([]);
});
