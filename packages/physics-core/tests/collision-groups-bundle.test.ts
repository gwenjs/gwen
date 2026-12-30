/**
 * A game that defines a table and does not use it ships no byte of it, checked on `dist`. And, in
 * dev, what stays of a `linkGroups` call once the file that made it runs again.
 */

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import v8 from "node:v8";
import vm from "node:vm";
import { build } from "vite";
import { describe, expect, it } from "vitest";
import { listed } from "../src/collision-groups.js";
import { defineCollisions, linkGroups, type PhysicsGroup } from "../src/index.js";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(pkgRoot, "dist/index.js");

/**
 * The chunks of the game entry of `root`, built by the bundler of the repo. Its comments name the
 * path of the entry, so two bundles compare only when they share the root.
 */
async function chunks(root: string, lines: readonly string[], dev: boolean) {
  const entry = path.join(root, "game.js");
  writeFileSync(entry, lines.join("\n"));
  const result = await build({
    configFile: false,
    root,
    logLevel: "silent",
    define: { __GWEN_DEV__: String(dev) },
    build: {
      write: false,
      minify: false,
      lib: { entry, formats: ["es"] },
      // The root of physics-core is bundled: its dist says that a table can leave.
      rollupOptions: { external: [/^@gwenjs\/(?!physics-core$)/, /^#gwen\//] },
    },
    resolve: { alias: [{ find: /^@gwenjs\/physics-core$/, replacement: dist }] },
  });
  const outputs = Array.isArray(result) ? result : [result];
  return outputs
    .flatMap((output) => ("output" in output ? output.output : []))
    .flatMap((chunk) => (chunk.type === "chunk" ? [chunk] : []));
}

/** The code of {@link chunks}. */
async function bundle(root: string, lines: readonly string[], dev = false): Promise<string> {
  return (await chunks(root, lines, dev)).map((chunk) => chunk.code).join("\n");
}

describe("defineCollisions in a bundle", () => {
  // Needs `pnpm build` (CI builds before it tests). A missing build FAILS here: it never skips.
  it("an unused table leaves the bundle", async () => {
    expect(existsSync(dist), `${dist} is missing: run pnpm build first`).toBe(true);
    expect(readFileSync(dist, "utf8")).toMatch(/\bdefineCollisions\b/);
    const load = `import { defineCollisions } from ${JSON.stringify(dist)};`;
    const game = 'console.log("game");';

    const root = mkdtempSync(path.join(tmpdir(), "gwen-collision-bundle-"));

    try {
      const bare = await bundle(root, [game]);
      const unused = await bundle(root, [
        load,
        'const Unused = defineCollisions({ unusedLeft: ["unusedRight"], unusedRight: [] });',
        game,
      ]);
      const used = await bundle(root, [
        load,
        'const Used = defineCollisions({ usedLeft: ["usedRight"], usedRight: [] });',
        'console.log("game", Used.usedLeft.name);',
      ]);

      expect(unused).toBe(bare);
      expect(used).toContain("usedRight");
      expect(used).toContain("PHYSICS:INVALID_COLLISION_GROUPS");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);

  it("unused package table", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "gwen-collision-bundle-"));
    try {
      for (const name of ["physics2d", "physics3d"]) {
        const entry = path.join(pkgRoot, "..", name, "dist/index.js");
        expect(existsSync(entry), `${entry} is missing: run pnpm build first`).toBe(true);
        expect(readFileSync(entry, "utf8"), name).toMatch(/\bdefineCollisions\b/);
        const load = `import { defineCollisions } from ${JSON.stringify(entry)};`;
        const game = 'console.log("game");';

        const bare = await bundle(root, [load, game]);
        const unused = await bundle(root, [
          load,
          'const Unused = defineCollisions({ unusedLeft: ["unusedRight"], unusedRight: [] });',
          game,
        ]);
        const used = await bundle(root, [
          load,
          'const Used = defineCollisions({ usedLeft: ["usedRight"], usedRight: [] });',
          'console.log("game", Used.usedLeft.name);',
        ]);

        expect(unused, name).toBe(bare);
        expect(used, name).toContain("usedRight");
        expect(used, name).toContain("PHYSICS:INVALID_COLLISION_GROUPS");
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("linkGroups in a bundle", () => {
  it("an unused linkGroups leaves the bundle", async () => {
    const entries = [dist, path.join(pkgRoot, "../physics2d/dist/index.js")];
    const root = mkdtempSync(path.join(tmpdir(), "gwen-collision-bundle-"));
    try {
      for (const entry of entries) {
        expect(existsSync(entry), `${entry} is missing: run pnpm build first`).toBe(true);
        expect(readFileSync(entry, "utf8"), entry).toMatch(/\blinkGroups\b/);
        const game = [
          `import { defineCollisions, linkGroups } from ${JSON.stringify(entry)};`,
          "const Kit = defineCollisions({ hero: [] });",
          "const Foes = defineCollisions({ enemy: [] });",
        ];

        const unused = await bundle(root, [...game, 'console.log("game", Kit.hero.name);']);
        // Nothing reads the two tables but the call: it stays.
        const called = await bundle(root, [...game, "linkGroups(Kit.hero, Foes.enemy);"]);

        expect(unused, entry).not.toContain("linkGroups");
        expect(called, entry).toContain("linkGroups");
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("a removed linkGroups call in a bundle", () => {
  it("no unlink code shipped", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "gwen-collision-bundle-"));
    try {
      const game = [
        `import { defineCollisions, linkGroups } from ${JSON.stringify(dist)};`,
        "const Kit = defineCollisions({ hero: [], foe: [] });",
        'console.log("game", Kit.hero.name);',
      ];
      const linking = [...game, "linkGroups(Kit.hero, Kit.foe);"];
      const dev = await bundle(root, linking, true);
      expect(dev).toContain("gwen.physicsUnlink");
      const prod = await bundle(root, linking);
      expect(prod).toContain("linkGroups");
      expect(prod).not.toContain("gwen.physicsUnlink");
      expect(prod).not.toMatch(/\.stack\b/);
      // Nothing keeps who made a link: the call adds no store to the game.
      const maps = (code: string) => code.match(/new (?:Weak)?Map\b/g)?.length;
      expect(maps(prod)).toBe(maps(await bundle(root, game)));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("linkGroups in a 3D bundle", () => {
  it("an unused linkGroups leaves the physics3d bundle", async () => {
    const entry = path.join(pkgRoot, "../physics3d/dist/index.js");
    expect(existsSync(entry), `${entry} is missing: run pnpm build first`).toBe(true);
    expect(readFileSync(entry, "utf8"), entry).toMatch(/\blinkGroups\b/);
    const root = mkdtempSync(path.join(tmpdir(), "gwen-collision-bundle-"));
    try {
      const game = [
        `import { defineCollisions, linkGroups } from ${JSON.stringify(entry)};`,
        "const Kit = defineCollisions({ hero: [] });",
        "const Foes = defineCollisions({ enemy: [] });",
      ];

      const unused = await bundle(root, [...game, 'console.log("game", Kit.hero.name);']);
      // Nothing reads the two tables but the call: it stays.
      const called = await bundle(root, [...game, "linkGroups(Kit.hero, Foes.enemy);"]);

      expect(unused).not.toContain("linkGroups");
      expect(called).toContain("linkGroups");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("the code of a world's groups in a bundle", () => {
  it("no dev key shipped", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "gwen-collision-bundle-"));
    try {
      const game = [
        `import { defineCollisions } from ${JSON.stringify(dist)};`,
        "console.log(defineCollisions({ a: [] }).a.name);",
      ];
      // Dev reads the file of the caller in the stack: a production build ships none of it.
      const dev = await bundle(root, game, true);
      expect(dev).toMatch(/\.stack\b/);
      expect(dev).toContain("gwen.physicsDevKey");
      const prod = await bundle(root, game);
      expect(prod).not.toMatch(/\.stack\b/);
      expect(prod).not.toContain("gwen.physicsDevKey");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);

  it("neither bundle holds CollisionBits", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "gwen-collision-bundle-"));
    try {
      /** What the production bundle of a game with the plugin of `name` keeps of physics-core. */
      const kept = async (name: string, factory: string) => {
        const entry = path.join(pkgRoot, "..", name, "dist/index.js");
        expect(existsSync(entry), `${entry} is missing: run pnpm build first`).toBe(true);
        const game = [
          `import { ${factory} } from ${JSON.stringify(entry)};`,
          `console.log(${factory});`,
        ];
        const built = await chunks(root, game, false);
        // The build of physics-core minifies its class names: the bundler names what it keeps.
        return built.flatMap((chunk) => chunk.modules[dist]?.renderedExports ?? []);
      };
      for (const [name, factory] of [
        ["physics3d", "Physics3DPlugin"],
        ["physics2d", "Physics2DPlugin"],
      ] as const) {
        const names = await kept(name, factory);
        // The control: the check reads what the bundle keeps.
        expect(names).toContain("WorldGroups");
        expect(names).not.toContain("CollisionBits");
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});

/** The bundle of the sources of the package `name`, every dependency left out. */
async function sources(name: string, dev: boolean): Promise<string> {
  const result = await build({
    configFile: false,
    root: path.join(pkgRoot, "..", name),
    logLevel: "silent",
    define: { __GWEN_DEV__: String(dev) },
    build: {
      write: false,
      minify: false,
      lib: { entry: "src/index.ts", formats: ["es"] },
      rollupOptions: { external: [/^@gwenjs\//, /^#gwen\//] },
    },
  });
  const outputs = Array.isArray(result) ? result : [result];
  return outputs
    .flatMap((output) => ("output" in output ? output.output : []))
    .map((chunk) => (chunk.type === "chunk" ? chunk.code : ""))
    .join("\n");
}

describe("a removed collider option in a bundle", () => {
  it("removed option leaves production bundles", async () => {
    const read = /["'](layer|mask)["'] in /;
    // What the check looks for is there in dev, so its absence says something.
    const core = await sources("physics-core", true);
    expect(core).toContain("LAYER_OPTION_REMOVED");
    expect(core).toMatch(read);
    expect(await sources("physics2d", true)).toMatch(read);
    expect(await sources("physics3d", true)).toMatch(read);
    for (const name of ["physics-core", "physics2d", "physics3d"]) {
      const code = await sources(name, false);
      expect(code, name).not.toContain("LAYER_OPTION_REMOVED");
      expect(code, name).not.toMatch(read);
    }
  }, 120_000);
});

/** The url a stack of this file names: the runner gives a path, a browser gives its url. */
const THIS_FILE = fileURLToPath(import.meta.url);

/** The line the Vite plugins write, run for this file. */
const UNLINK = `globalThis[Symbol.for("gwen.physicsUnlink")]?.(${JSON.stringify(THIS_FILE)});`;

/** A full garbage collection of this process. */
function collector(): () => void {
  v8.setFlagsFromString("--expose-gc");
  const gc: unknown = vm.runInNewContext("gc");
  if (typeof gc !== "function") throw new Error("gc is not exposed");
  return () => void gc();
}

/** Links a group of a table to `other`: only the link records can keep its list afterwards. */
function linkOnce(other: PhysicsGroup) {
  const { hero } = defineCollisions({ hero: [] });
  linkGroups(hero, other);
  const linked = hero[listed].length;
  return { linked, list: new WeakRef(hero[listed]) };
}

describe("a file that runs again", () => {
  it.runIf(__GWEN_DEV__)("keeps no list whose links all left", async () => {
    const collect = collector();
    const { foe } = defineCollisions({ foe: [] });
    const { linked, list } = linkOnce(foe);

    vm.runInThisContext(UNLINK);
    // A WeakRef keeps its target until the running job ends.
    await new Promise((resolve) => setImmediate(resolve));
    collect();

    expect([linked, foe[listed].length]).toEqual([1, 0]);
    expect(list.deref()).toBeUndefined();
  });
});
