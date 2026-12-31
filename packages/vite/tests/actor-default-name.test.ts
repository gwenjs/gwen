/**
 * `gwen:actor-name` on an actor exported by default, and on an actor of an imported prefab: the
 * transform of the pipeline, with real files, a real Vite resolver and a real build.
 */

import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { BUILT_IN_UNITS } from "../src/pipeline/registry.js";
import { gwenVitePlugin } from "../src/plugins/index.js";
import { build, createServer } from "./isolated-server.js";
import { applyTransform, openPipeline, resolveRelativeId } from "./transform-pipeline/helpers.js";

const PACKAGE = fileURLToPath(new URL("../", import.meta.url));
const ACTOR = 'import { defineActor } from "@gwenjs/core/actor";\n';
const PREFAB = 'import { definePrefab } from "@gwenjs/core/actor";\n';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A folder under `parent` that holds `files`, by path from its root. */
function project(files: Readonly<Record<string, string>>, parent = tmpdir()): string {
  const root = realpathSync(mkdtempSync(join(parent, ".actor-default-name-")));
  roots.push(root);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  return root;
}

/** The names written into the `defineActor` calls of `code`, in source order. */
function names(code: string): string[] {
  return [...code.matchAll(/defineActor\("([^"]+)"/g)].map((match) => match[1] ?? "");
}

/** The names the pipeline writes into `code`, the module at `id` of the project at `root`. */
async function namesOf(root: string, id: string, code: string): Promise<string[]> {
  const pipeline = await openPipeline({ units: [...BUILT_IN_UNITS], root });
  const out = await applyTransform(pipeline, code, id, resolveRelativeId);
  return names(out?.code ?? code);
}

/** The name of the actor a module at `id` exports by default. */
async function defaultName(root: string, id: string): Promise<string> {
  const written = await namesOf(root, id, `${ACTOR}export default defineActor(() => 0);\n`);
  return written[0] ?? "";
}

describe("the actor of an imported prefab", () => {
  it("re-export is named, unread import stays", async () => {
    const prefab = (name: string) => `${PREFAB}export const ${name} = definePrefab([]);\n`;
    const parent = project({
      "shared/out.ts": prefab("Out"),
      "shared/aliased.ts": prefab("Aliased"),
      "shared/linked/package.json": '{ "name": "linked", "type": "module", "main": "index.ts" }',
      "shared/linked/index.ts": prefab("Linked"),
      "game/node_modules/vendor/package.json": '{ "name": "vendor", "main": "index.js" }',
      "game/node_modules/vendor/index.js": prefab("Vendor"),
      "game/src/base.ts": prefab("Base"),
      "game/src/auto.ts": "export const Auto = definePrefab([]);\n",
      "game/src/gwen.ts": 'export { definePrefab } from "@gwenjs/core/actor";\n',
      "game/src/own.ts":
        'import { definePrefab } from "./gwen";\nexport const Own = definePrefab([]);\n',
      "game/src/kit.ts": 'export * from "./base";\nexport { Base as Renamed } from "./base";\n',
    });
    const root = join(parent, "game");
    symlinkSync(join(parent, "shared/linked"), join(root, "node_modules/linked"));
    const code = `${ACTOR}import { Renamed, Base } from "./kit";
import { Aliased } from "@shared/aliased";
import { Linked } from "linked";
import { Out } from "../../shared/out";
import { Vendor } from "vendor";
import { Made } from "virtual:prefab";
import { Lost } from "unknown-package";
import { Auto } from "./auto";
import { Own } from "./own";

export const Through = defineActor(Renamed, () => 0) satisfies object;
export const Star = defineActor(Base, () => 0) satisfies object;
export const Alias = defineActor(Aliased, () => 0) satisfies object;
export const Link = defineActor(Linked, () => 0) satisfies object;
export const Outside = defineActor(Out, () => 0) satisfies object;
export const Installed = defineActor(Vendor, () => 0) satisfies object;
export const Virtual = defineActor(Made, () => 0) satisfies object;
export const Unknown = defineActor(Lost, () => 0) satisfies object;
export const Implicit = defineActor(Auto, () => 0) satisfies object;
export const Barred = defineActor(Own, () => 0) satisfies object;
`;
    const alias = [{ find: "@shared", replacement: join(parent, "shared") }];
    const server = await createServer({
      root,
      configFile: false,
      logLevel: "silent",
      resolve: { alias },
      // Discovery would read `vendor` in the background, also after the folder is removed.
      optimizeDeps: { noDiscovery: true },
      plugins: [
        {
          name: "test:virtual-prefab",
          resolveId: (id) => (id === "virtual:prefab" ? "\0virtual:prefab" : undefined),
        },
      ],
    });
    try {
      const resolve = async (source: string, importer: string | undefined) => {
        const found = await server.environments.client.pluginContainer.resolveId(source, importer);
        return found?.id ?? null;
      };
      const pipeline = await openPipeline({
        units: [...BUILT_IN_UNITS],
        root,
        aliases: alias,
        resolveId: resolve,
        autoImports: [{ name: "definePrefab", from: "@gwenjs/core/actor" }],
      });
      const out = await applyTransform(pipeline, code, join(root, "src/actors.ts"), resolve);

      expect(names(out?.code ?? code)).toEqual([
        "Through",
        "Star",
        "Alias",
        "Link",
        "Outside",
        "Implicit",
        "Barred",
      ]);
    } finally {
      await server.close();
    }
  });

  it("imported string stays, prefab is named", async () => {
    const root = project({
      "src/names.ts": `${PREFAB}export const NAME = "imported";\nexport const Prefab = definePrefab([]);\n`,
    });
    const module = (body: string) =>
      `${ACTOR}import { NAME, Prefab } from "./names";\nconst LOCAL = "local";\n${body}\n`;
    const written = async (body: string) => namesOf(root, join(root, "src/hero.ts"), module(body));

    expect(
      await written(`export const Kept = defineActor(NAME, Prefab, () => 0) satisfies object;
export const Short = defineActor(NAME, () => 0) satisfies object;
export const Made = defineActor(Prefab, () => 0) satisfies object;
export default defineActor(NAME, () => 0);`),
    ).toEqual(["Made"]);
    expect(await written('export default defineActor("own", Prefab, () => 0);')).toEqual(["own"]);
    expect(await written("export default defineActor(LOCAL, () => 0);")).toEqual([]);
    expect(await written("export default defineActor(NAME, Prefab, () => 0);")).toEqual([]);
    expect(await written("export default defineActor(Prefab, () => 0);")).toEqual([
      expect.stringMatching(/^hero-[a-z][0-9a-z]{3}$/),
    ]);
  });
});

describe("the name of a default export", () => {
  it("hero and actor files never clash", async () => {
    const root = "/games/one";
    const first = await defaultName(root, `${root}/a/hero.ts`);
    const second = await defaultName(root, `${root}/b/hero.ts`);
    expect(first).toMatch(/^hero-[a-z][0-9a-z]{3}$/);
    expect(second).toMatch(/^hero-[a-z][0-9a-z]{3}$/);
    expect(first).not.toBe(second);
    // A file named `actor.ts` never reads as a counter name of core, `actor-<digits>`.
    for (let index = 0; index < 40; index += 1) {
      expect(await defaultName(root, `${root}/x${index}/actor.ts`)).toMatch(
        /^actor-[a-z][0-9a-z]{3}$/,
      );
    }
  });

  it("place from the root only", async () => {
    const name = await defaultName("/games/one", "/games/one/src/hero.ts");
    expect(name).toMatch(/^hero-/);
    expect(await defaultName("/other/two", "/other/two/src/hero.ts")).toBe(name);
    expect(await defaultName("/games/one", "/games/one/src/hero.ts?v=2")).toBe(name);
    expect(await defaultName("/games/one", "/games/one/src\\hero.ts")).toBe(name);

    // Outside the root the place starts with `../`: the same from any root beside the file.
    const outside = await defaultName("/a/game", "/a/shared/hero.ts");
    expect(await defaultName("/b/c/game", "/b/c/shared/hero.ts")).toBe(outside);
    expect(await defaultName("/a/game", "/a/game/shared/hero.ts")).not.toBe(outside);
  });

  it("release name is the dev name", { timeout: 120_000 }, async () => {
    const root = project(
      {
        "src/actors/hero.ts": `import { defineActor, definePrefab } from "@gwenjs/core/actor";
export default defineActor(definePrefab([]), () => 0);
`,
        "src/main.ts": 'import Hero from "./actors/hero";\nconsole.log(Hero.__actorName__);\n',
      },
      PACKAGE,
    );
    const server = await createServer({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [gwenVitePlugin()],
    });
    let served: string;
    try {
      served = (await server.transformRequest("/src/actors/hero.ts"))?.code ?? "";
    } finally {
      await server.close();
    }
    const name = names(served)[0] ?? "";
    expect(name).toMatch(/^hero-[a-z][0-9a-z]{3}$/);

    await build({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [gwenVitePlugin()],
      build: { rolldownOptions: { input: join(root, "src/main.ts"), external: /^@gwenjs\// } },
    });
    const dist = join(root, "dist");
    const bundle = readdirSync(dist, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".js"))
      .map((file) => readFileSync(join(dist, file), "utf8"))
      .join("\n");

    expect(bundle).toContain(name);
    expect(bundle).not.toContain("actors/hero");
    expect(bundle).not.toContain(root);
  });
});
