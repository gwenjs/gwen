/**
 * @file The variant guard and the modules a kit brings: a real production `vite build` and a real
 * dev server, with the public `gwen()` and the real physics2d. Needs `pnpm build:ts`.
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
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gwen } from "@gwenjs/vite";
import { build, createServer } from "vite";
import { afterEach, describe, expect, it } from "vitest";

/** The `@gwenjs` packages this suite depends on. The guard reads them from the game's own folder. */
const LINKED = fileURLToPath(new URL("../node_modules/@gwenjs", import.meta.url));
const KITS = JSON.stringify(
  fileURLToPath(new URL("./fixtures/kit-import-guard/kits.ts", import.meta.url)),
);
const SCENE = "/src/scenes/Level.ts";
const LEVEL = `
import { defineActor, definePrefab, useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter } from "@gwenjs/core/scene";
import { useBoxCollider, useDynamicBody } from "@gwenjs/physics2d";

const Hero = defineActor(definePrefab([]), () => {
  useDynamicBody({ fixedRotation: true });
  useBoxCollider({ w: 40, h: 40 });
});

export const Level = defineScene("kit-import-guard-level", () => {
  const hero = useActor(Hero);
  onEnter(() => hero.spawn());
});
`;

const CODE = "VITE:VARIANT_REQUIRED";
const NOT_BROUGHT =
  'src/scenes/Level.ts imports @gwenjs/physics2d, but "@gwenjs/physics2d" is not in modules and brought by no module (the build is "physics2d").';
const NEEDS_2D =
  'src/scenes/Level.ts imports @gwenjs/physics2d, which needs the "physics2d" variant; the build is "light".';
const PINNED = 'engine: { variant: "physics2d" }, ';

/** `gwen.config.ts` of a game that lists one call of a kit. */
const listing = (kit: string, call: string, engine = ""): string => `
import { defineConfig } from "@gwenjs/app";
import { ${kit} } from ${KITS};
export default defineConfig({ ${engine}modules: [${call}] });
`;

/** A config with no physics, listed or brought. */
const withoutPhysics = (engine = ""): string => `
import { defineConfig } from "@gwenjs/app";
export default defineConfig({ ${engine}modules: [] });
`;

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A game folder with `config` as its `gwen.config.ts` and a scene that imports physics2d. */
function game(config: string): string {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "gwen-kit-import-guard-")));
  roots.push(root);
  const write = (file: string, text: string): void => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  // The kit of the sandbox looks for the package of its optional slot in the game.
  const dependencies = { "@gwenjs/physics2d": "*" };
  const manifest = { name: "kit-import-guard-game", type: "module", dependencies };
  write("package.json", JSON.stringify(manifest));
  write("gwen.config.ts", config);
  write(SCENE, LEVEL);
  write(
    ".gwen/index.html",
    `<!doctype html><html><body><script type="module" src="/@gwenjs/gwen-entry"></script></body></html>`,
  );
  mkdirSync(path.join(root, "node_modules"));
  symlinkSync(LINKED, path.join(root, "node_modules", "@gwenjs"), "dir");
  return root;
}

/** The message of the guard error in `error`, its causes or its `errors` list. */
function guardMessage(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  if ("code" in error && error.code === CODE && "message" in error) return String(error.message);
  if ("errors" in error && Array.isArray(error.errors)) {
    for (const each of error.errors) {
      const found = guardMessage(each);
      if (found !== undefined) return found;
    }
  }
  return "cause" in error ? guardMessage(error.cause) : undefined;
}

/** `"accepted"`, or the guard's message. Any other failure is thrown. */
async function outcome(run: Promise<unknown>): Promise<string> {
  try {
    await run;
    return "accepted";
  } catch (error) {
    const message = guardMessage(error);
    if (message === undefined) throw error;
    return message;
  }
}

/** A production build of the game. */
function produce(root: string): Promise<unknown> {
  return build({
    root,
    configFile: false,
    logLevel: "silent",
    mode: "production",
    plugins: gwen({ root }),
    build: {
      outDir: "dist",
      minify: true,
      rollupOptions: { input: { index: path.join(root, ".gwen/index.html") } },
    },
  });
}

/**
 * True when one script of the build installs physics2d with the gravity of the kit. The code of the
 * plugin alone does not tell: the body composables of the scene bring it too.
 */
function holdsKitPhysics2D(root: string): boolean {
  const dist = path.join(root, "dist");
  return readdirSync(dist, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".js"))
    .some((file) => readFileSync(path.join(dist, file), "utf8").includes("4321.5"));
}

/** The scene module as a real dev server gives it on request. */
async function served(root: string): Promise<string> {
  const server = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    cacheDir: path.join(root, ".vite"),
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, watch: null },
    plugins: [
      ...gwen({ root }),
      {
        name: "test:no-prebundle",
        configResolved(config) {
          config.optimizeDeps.include = [];
          for (const environment of Object.values(config.environments)) {
            environment.optimizeDeps.include = [];
          }
        },
      },
    ],
  });
  try {
    const result = await server.transformRequest(SCENE);
    return result?.code ?? "";
  } finally {
    await server.close();
  }
}

describe("the variant guard counts the modules a kit brings", { timeout: 240_000 }, () => {
  it("a build accepts the body a kit brings", async () => {
    const root = game(listing("platformer", "platformer()"));

    expect(await outcome(produce(root))).toBe("accepted");
    expect(holdsKitPhysics2D(root)).toBe(true);
  });

  it("a dev server accepts the body a kit brings", async () => {
    let code = "";
    const run = served(game(listing("platformer", "platformer()"))).then((text) => {
      code = text;
    });

    expect(await outcome(run)).toBe("accepted");
    expect(code).toContain("kit-import-guard-level");
  });

  it("a kit in a kit brings physics2d to the guard", async () => {
    const root = game(listing("world", "world()"));

    expect(await outcome(produce(root))).toBe("accepted");
    expect(holdsKitPhysics2D(root)).toBe(true);
  });

  it("a turned off slot refuses the body", async () => {
    const off = game(listing("sandbox", "sandbox({ modules: { physics2d: false } })", PINNED));
    const on = game(listing("sandbox", "sandbox()", PINNED));

    expect([await outcome(produce(off)), await outcome(produce(on))]).toEqual([
      expect.stringContaining(NOT_BROUGHT),
      "accepted",
    ]);
  });

  it("a build refuses a body with no physics in modules", async () => {
    const light = game(withoutPhysics());
    const pinned = game(withoutPhysics(PINNED));

    expect([await outcome(produce(light)), await outcome(produce(pinned))]).toEqual([
      expect.stringContaining(NEEDS_2D),
      expect.stringContaining(NOT_BROUGHT),
    ]);
  });

  it("a dev server refuses a body with no physics in modules", async () => {
    const light = game(withoutPhysics());
    const pinned = game(withoutPhysics(PINNED));

    expect([await outcome(served(light)), await outcome(served(pinned))]).toEqual([
      expect.stringContaining(NEEDS_2D),
      expect.stringContaining(NOT_BROUGHT),
    ]);
  });
});
