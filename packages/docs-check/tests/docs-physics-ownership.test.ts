/**
 * The physics2d pages document what the merged code does: a body starts at the pose of its
 * transform, owns it afterwards, moves with `teleport`, and warns in dev when the transform is
 * written under it. Each fact is pinned in English and in French.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFences } from "../src/fences.js";
import { findRustPin, readRustFiles } from "../src/rust-pin.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const BODIES_TS = "packages/physics2d/src/types/bodies.ts";
const POSE_RS = "crates/gwen-core/src/physics2d/pose.rs";
const WORLD_RS = "crates/gwen-core/src/physics2d/world.rs";
const API_PAGES = ["docs/api/physics2d.md", "docs/fr/api/physics2d.md"];
const COMPOSABLE_PAGES = [
  "docs/physics/physics2d-composables.md",
  "docs/fr/physics/physics2d-composables.md",
];
const FOUR_CODES = [
  "PHYSICS2D:SUSPECT_COLLIDER_SIZE",
  "PHYSICS2D:SUSPECT_GRAVITY",
  "PHYSICS2D:TRANSFORM_OWNED_BY_BODY",
  "PHYSICS2D:TILEMAP_KEY_SHARED",
];

function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

function isFrench(file: string): boolean {
  return file.startsWith("docs/fr/");
}

/** The text from the heading that carries `{#anchor}` to the next heading of the same or a higher level. */
function part(page: string, anchor: string): string {
  const lines = page.split("\n");
  const start = lines.findIndex((line) => /^#{1,6} /.test(line) && line.includes(`{#${anchor}}`));
  if (start === -1) return "";
  const level = (/^(#+) /.exec(lines[start] ?? "")?.[1] ?? "#").length;
  const body: string[] = [lines[start] ?? ""];
  for (const line of lines.slice(start + 1)) {
    const heading = /^(#{1,6}) /.exec(line);
    if (heading !== null && (heading[1] ?? "").length <= level) break;
    body.push(line);
  }
  return body.join("\n");
}

/** The text of the section whose heading starts with `head`, up to the next heading. */
function section(page: string, head: string): string {
  const start = page.indexOf(head);
  if (start === -1) return "";
  const rest = page.slice(start + head.length);
  const end = rest.search(/\n##+ /);
  return end === -1 ? rest : rest.slice(0, end);
}

function anchorsOf(text: string): string[] {
  return [...text.matchAll(/\{#([\w-]+)\}/g)].map((match) => match[1] ?? "").sort();
}

function codesOf(text: string): string[] {
  const codes = [...text.matchAll(/`(PHYSICS2D:[A-Z_]+)`/g)].map((match) => match[1] ?? "");
  return [...new Set(codes)].sort();
}

/** Names of the interfaces of `bodies.ts` that declare a `teleport(` member. */
function teleportInterfaces(): string[] {
  const names: string[] = [];
  let current = "";
  for (const line of read(BODIES_TS).split("\n")) {
    const head = /^export interface (\w+)/.exec(line);
    if (head !== null) current = head[1] ?? "";
    if (/^\s+teleport\(x: number, y: number\): void;/.test(line)) names.push(current);
  }
  return names.sort();
}

function errorsPage(file: string): string {
  return read(isFrench(file) ? "docs/fr/api/errors.md" : "docs/api/errors.md");
}

describe("physics2d pose, ownership and teleport docs", () => {
  it.each(API_PAGES)(
    "api page %s says suspectWarnings controls four warnings and names the ownership warning",
    (rel) => {
      const page = read(rel);
      const french = isFrench(rel);
      expect(page).not.toMatch(/\btwo warnings\b|\bdeux avertissements\b/i);
      expect(page).toMatch(french ? /quatre avertissements/ : /four warnings/);
      expect(page).not.toMatch(french ? /trois avertissements/ : /three warnings/);
      const units = section(page, french ? "### Unités du monde" : "### World units");
      expect(units).not.toBe("");
      for (const code of FOUR_CODES) expect(units, code).toContain(code);
      expect(units).toMatch(french ? /coupe les quatre/ : /turns all four off/);
      expect(units).not.toMatch(french ? /coupe les deux/ : /turns both off/);
      expect(units).toMatch(
        french
          ? /quand un autre code écrit le transform de ce corps/
          : /when other code writes the transform of that body/,
      );
    },
  );

  it.each(COMPOSABLE_PAGES)(
    "composables page %s names the four dev warnings in the suspectWarnings row",
    (rel) => {
      const row = read(rel)
        .split("\n")
        .find((line) => line.startsWith("| `suspectWarnings`"));
      expect(row, `${rel} has no suspectWarnings row`).toBeDefined();
      for (const code of FOUR_CODES) expect(row, code).toContain(code);
    },
  );

  it.each(API_PAGES)(
    "api page %s documents the start pose, read at the first step, and the explicit position that wins",
    (rel) => {
      const page = read(rel);
      expect(page, `${rel} lacks the pose and ownership section`).toContain(
        "{#pose-and-ownership}",
      );
      const start = part(page, "start-pose");
      expect(start, `${rel} lacks the start pose section`).not.toBe("");
      for (const name of [
        "useDynamicBody",
        "useStaticBody",
        "useKinematicBody",
        "useBoxCollider",
        "useSphereCollider",
        "useCapsuleCollider",
        "placeActor",
        "initialPosition",
        "initialRotation",
        "addRigidBody",
      ]) {
        expect(start, name).toContain(`\`${name}`);
      }
      expect(start).toMatch(
        isFrench(rel)
          ? /lue au premier pas de physique, pas quand le composable s'exécute/
          : /read at the first (physics )?step, not when the composable runs/,
      );
      expect(start).toMatch(
        isFrench(rel) ? /position explicite l'emporte/i : /An explicit position wins/,
      );
      expect(start).toMatch(
        isFrench(rel)
          ? /première frame après la création ou l'activation du corps/
          : /first frame after the body is created or enabled/,
      );
    },
  );

  it.each(API_PAGES)(
    "api page %s documents ownership: dynamic and kinematic overwrite a write, fixed does not, and the warning links to its errors section",
    (rel) => {
      const page = read(rel);
      const owned = part(page, "ownership");
      expect(owned, `${rel} lacks the ownership section`).not.toBe("");
      for (const kind of ["dynamic", "kinematic", "fixed"]) expect(owned).toContain(`\`${kind}\``);
      expect(owned).toMatch(
        isFrench(rel)
          ? /`setPosition`, `translate`, `rotateTo`, `rotate` ou `teleport` de `useTransform\(\)`\) est écrasée au pas suivant/
          : /`setPosition`, `translate`, `rotateTo`, `rotate` or `teleport` of `useTransform\(\)`\) is overwritten at the next step/,
      );
      expect(owned).toMatch(isFrench(rel) ? /le corps ne l'écrase pas/ : /does not overwrite it/);
      expect(owned).toMatch(
        isFrench(rel)
          ? /Un corps ne lit ni n'écrit jamais l'échelle de son propre nœud/
          : /A body never reads or writes the scale of its own node/,
      );
      expect(owned).toContain("`suspectWarnings: false`");
      const link = `${isFrench(rel) ? "/fr" : ""}/api/errors#physics2d-transform-owned-by-body`;
      expect(owned).toContain(`](${link})`);
      expect(errorsPage(rel)).toContain("{#physics2d-transform-owned-by-body}");
    },
  );

  it.each(API_PAGES)(
    "api page %s documents teleport on every handle that declares it, teleportBody, and the three codes with the limit of the world",
    (rel) => {
      expect(teleportInterfaces()).toEqual([
        "DynamicBodyHandle",
        "KinematicBodyHandle",
        "StaticBodyHandle",
      ]);
      const limit = readRustFiles(path.join(repoRoot, path.dirname(WORLD_RS)))
        .map((file) => /pub const MAX_WORLD_EXTENT: f32 = ([\d.e+]+);/.exec(file.text)?.[1])
        .find((value) => value !== undefined);
      expect(Number(limit)).toBe(1e7);
      const body = part(read(rel), "teleport");
      expect(body, `${rel} lacks the teleport section`).not.toBe("");
      for (const name of teleportInterfaces()) expect(body, name).toContain(`\`${name}\``);
      expect(body).toContain("teleportBody(entityId, x, y)");
      expect(body).toContain("1e7");
      const errors = errorsPage(rel);
      for (const [code, anchor] of [
        ["PHYSICS2D:INVALID_POSITION", "physics2d-invalid-position"],
        ["PHYSICS2D:STALE_ENTITY", "physics2d-stale-entity"],
        ["PHYSICS2D:BODY_NOT_FOUND", "physics2d-body-not-found"],
      ] as const) {
        expect(body, code).toContain(`\`${code}\``);
        expect(errors, `${anchor} is not an anchor of the errors page`).toContain(`{#${anchor}}`);
      }
    },
  );

  it.each(API_PAGES)(
    "api page %s says what teleport keeps, when the body is there, and how it differs from moveTo",
    (rel) => {
      const body = part(read(rel), "teleport");
      expect(body, `${rel} lacks the teleport section`).not.toBe("");
      const facts: readonly (readonly [string, RegExp])[] = isFrench(rel)
        ? [
            ["rotation kept", /rotation et la vitesse/],
            ["there on return", /à la fin de l'appel/],
            ["collider at the next step", /collider[^.]*au pas suivant/],
            ["no interpolation", /interpol/],
            ["disabled", /désactivé/],
            ["moveTo aims", /`moveTo\(x, y, angle\)`[^.]*pour le pas suivant/],
            ["moveTo angle", /angle[^.]*0 s'il est omis/],
            ["moveTo fixedRotation", /Avec `fixedRotation`, l'angle vaut toujours 0/],
          ]
        : [
            ["rotation kept", /rotation and (the )?(linear )?velocity are kept/i],
            ["there on return", /when the call returns/],
            ["collider at the next step", /collider[^.]*at the next step/],
            ["no interpolation", /interpolate/],
            ["disabled", /disabled/],
            ["moveTo aims", /`moveTo\(x, y, angle\)`[^.]*(aims|for) the next step/],
            ["moveTo angle", /angle[^.]*defaults to 0/],
            ["moveTo fixedRotation", /With `fixedRotation`, the angle is always 0/],
          ];
      for (const [label, pattern] of facts) expect(body, label).toMatch(pattern);
    },
  );

  it.each(API_PAGES)(
    "api page %s tells the teleport of a body from the teleport of useTransform()",
    (rel) => {
      const body = part(read(rel), "teleport");
      expect(body, `${rel} lacks the teleport section`).not.toBe("");
      expect(body).toMatch(
        isFrench(rel)
          ? /`useTransform\(\)\.teleport\(x, y\)` sert à une entité sans corps/
          : /`useTransform\(\)\.teleport\(x, y\)` is for an entity with no body/,
      );
      expect(body).toMatch(
        isFrench(rel)
          ? /passe d'un coup à la nouvelle position, sans interpolation/
          : /jumps to the new position with no interpolation/,
      );
    },
  );

  it.each(API_PAGES)(
    "api page %s lists addRigidBody and teleportBody in the service table",
    (rel) => {
      const rows = read(rel)
        .split("\n")
        .filter((line) => line.startsWith("| `"));
      for (const name of ["addRigidBody", "teleportBody"]) {
        expect(
          rows.some((row) => row.startsWith(`| \`${name}\` |`)),
          `${rel} has no ${name} row`,
        ).toBe(true);
      }
      const add = rows.find((row) => row.startsWith("| `addRigidBody` |")) ?? "";
      expect(add).toContain("x: number, y: number, opts?) => number");
      expect(add).toContain("x?: undefined, y?: undefined, opts?) => number");
      expect(add).not.toMatch(/x\?: number|y\?: number/);
    },
  );

  it.each([...API_PAGES, ...COMPOSABLE_PAGES])(
    "page %s says offsetX and offsetY move the collider from the body and not the body",
    (rel) => {
      const page = read(rel);
      const french = isFrench(rel);
      expect(page).toMatch(
        french
          ? /`offsetX` et `offsetY`[^.]*déplacent le collider par rapport au corps/
          : /`offsetX` and `offsetY`[^.]*move the collider from the body/,
      );
      expect(page).toMatch(french ? /ne déplacent pas le corps/ : /do not move the body/);
      expect(page).not.toContain(
        french ? "par rapport à l'origine de l'acteur" : "from actor origin",
      );
    },
  );

  it.each(API_PAGES)(
    "api page %s states the non-uniform parent scale limit of the pose of a child body",
    (rel) => {
      const pose = readRustFiles(path.join(repoRoot, path.dirname(POSE_RS)))
        .map((file) => file.text)
        .join("\n");
      expect(pose).toContain("non-uniform or mirrored PARENT scale");
      const limits = part(read(rel), "pose-limits");
      expect(limits, `${rel} lacks the limits section`).not.toBe("");
      expect(limits).toMatch(isFrench(rel) ? /non uniforme/ : /non-uniform/);
      expect(limits).toMatch(isFrench(rel) ? /miroir/ : /mirrored/);
      expect(limits).toMatch(isFrench(rel) ? /rotation[^.]*opposée/ : /rotation[^.]*negated/);
      const cites = [...limits.matchAll(/`(crates\/[\w./-]+)#(\w+)`/g)];
      expect(cites.length).toBeGreaterThan(0);
      for (const [, file, symbol] of cites) {
        const relPath = file ?? "";
        const name = symbol ?? "";
        if (relPath.endsWith(".rs")) {
          expect(
            findRustPin({ dir: path.join(repoRoot, path.dirname(relPath)), symbol: name }).count,
            `${relPath}#${name}`,
          ).toBeGreaterThan(0);
        } else {
          expect(read(relPath), `${relPath}#${name}`).toMatch(new RegExp(`\\bfn ${name}\\b`));
        }
      }
    },
  );

  it.each(COMPOSABLE_PAGES)(
    "composables page %s lists teleport on the three body handles and moveTo with its default angle",
    (rel) => {
      const methods = part(read(rel), "body-handle-methods");
      expect(methods, `${rel} lacks the handle methods section`).not.toBe("");
      for (const name of teleportInterfaces()) expect(methods, name).toContain(name);
      expect(methods.split("teleport(x: number, y: number): void").length - 1).toBe(
        teleportInterfaces().length,
      );
      expect(methods).toContain("moveTo(x: number, y: number, angle?: number): void");
      expect(methods).toMatch(isFrench(rel) ? /0 par défaut/ : /defaults to 0/);
      expect(methods).toMatch(
        isFrench(rel)
          ? /Avec `fixedRotation`, l'angle vaut toujours 0/
          : /With `fixedRotation`, the angle is always 0/,
      );
    },
  );

  it.each(API_PAGES)(
    "api page %s carries a check example that calls teleport and moveTo",
    (rel) => {
      const examples = extractFences(read(rel), rel).filter((fence) => fence.tag === "check");
      const calls = examples.filter(
        (fence) => fence.code.includes(".teleport(") && fence.code.includes(".moveTo("),
      );
      expect(calls, `${rel} has no check fence with .teleport( and .moveTo(`).toHaveLength(1);
    },
  );

  it("the pose and ownership sections hold the same anchors and the same error codes in English and French", () => {
    const [english, french] = API_PAGES.map((rel) => part(read(rel), "pose-and-ownership"));
    expect(english, "no English section").not.toBe("");
    expect(french, "no French section").not.toBe("");
    expect(anchorsOf(french ?? "")).toEqual(anchorsOf(english ?? ""));
    expect(anchorsOf(english ?? "")).toEqual([
      "ownership",
      "pose-and-ownership",
      "pose-limits",
      "start-pose",
      "teleport",
    ]);
    expect(codesOf(french ?? "")).toEqual(codesOf(english ?? ""));
    expect(codesOf(english ?? "")).toEqual([
      "PHYSICS2D:BODY_NOT_FOUND",
      "PHYSICS2D:INVALID_POSITION",
      "PHYSICS2D:STALE_ENTITY",
      "PHYSICS2D:TRANSFORM_OWNED_BY_BODY",
    ]);
  });
});

describe("2D static body docs", () => {
  it.each(API_PAGES)("%s: the static body options list no field", (file) => {
    const text = section(read(file), '### StaticBodyOptions<"2d">');
    expect([...text.matchAll(/`(\w+)\?`/g)].map((match) => match[1])).toEqual([]);
    expect(text).toContain("`sensor: true`");
  });

  it.each(["docs/advanced/actor-pool.md", "docs/fr/advanced/actor-pool.md"])(
    "%s names the static body among the 2D bodies a release leaves frozen",
    (file) => {
      const sentences = read(file).replace(/\n/g, " ").split(". ");
      const frozen = sentences.filter((line) => /stays? frozen|reste(?:nt)? gelé/.test(line));
      expect(frozen).toHaveLength(1);
      expect(frozen[0]).toContain("`useKinematicBody`");
      expect(frozen[0]).toContain("`useStaticBody`");
    },
  );
});
