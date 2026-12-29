/**
 * `physics3dMeshWorker`: real builds of a 3D game. The BVH worker and its wasm ship only when a
 * module of the game can add a mesh collider.
 */

import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { build } from "./isolated-server.js";

const packages = fileURLToPath(new URL("../../", import.meta.url));
const bvhWasm = join(packages, "physics3d", "wasm", "bvh", "gwen_core_bg.wasm");
const TIMEOUT = 120_000;

const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

let base = "";
let apps = 0;
beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "gwen-vite-physics3d-mesh-")));
  mkdirSync(join(base, "node_modules", "@gwenjs"), { recursive: true });
  for (const name of ["app", "core", "kit", "physics3d", "vite"]) {
    symlinkSync(join(packages, name), join(base, "node_modules", "@gwenjs", name), "dir");
  }
});
afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

/** A game of its own per build: one scene, one actor in `src/ground.ts`. */
function game(ground: string, config: string): string {
  const root = join(base, `app-${(apps += 1)}`);
  const write = (file: string, text: string): void => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  write("package.json", `{ "name": "game", "type": "module" }`);
  write(
    "gwen.config.ts",
    `import { defineConfig } from "@gwenjs/app";\nimport physics3d from "@gwenjs/physics3d/module";\nexport default defineConfig({ mainScene: "main", modules: [physics3d()], ${config} });\n`,
  );
  write(
    "index.html",
    `<!doctype html><html><body><script type="module" src="/@gwenjs/gwen-entry"></script></body></html>`,
  );
  write(
    "src/scenes/main.ts",
    `import { defineScene } from "@gwenjs/core/scene";\nimport { Ground } from "../ground";\nexport const Main = defineScene("main", () => {\n  void Ground;\n});\n`,
  );
  write("src/ground.ts", ground);
  return root;
}

/** `src/ground.ts`: `imports`, then an actor that runs `body`. */
const actor = (imports: string, body: string): string =>
  `${imports}import { defineActor, definePrefab } from "@gwenjs/core/actor";\nexport const Ground = defineActor(definePrefab([]), () => {\n  ${body}\n});\n`;

const MESH = `useMeshCollider({ vertices: new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]), indices: new Uint32Array([0, 1, 2]) });`;
const physics = (names: string): string => `import { ${names} } from "@gwenjs/physics3d";\n`;
const USE_ENGINE = `import { useEngine } from "@gwenjs/core";\n`;

const MESH_GAME = actor(physics("useStaticBody, useMeshCollider"), `useStaticBody();\n  ${MESH}`);

interface Built {
  /** The error of a failed build, or undefined. */
  failure: unknown;
  /** The `physics3dMeshWorker` value `gwen:features` settled. */
  flag: unknown;
  warnings: string[];
  workers: string[];
  wasms: string[];
}

function flagOf(plugins: ReturnType<typeof gwen>): unknown {
  const api: unknown = plugins.find((plugin) => plugin.name === "gwen:features")?.api;
  const flags =
    typeof api === "object" && api !== null && "flags" in api && typeof api.flags === "function"
      ? api.flags()
      : undefined;
  return flags instanceof Map ? flags.get("physics3dMeshWorker") : undefined;
}

async function buildGame(ground: string, config = ""): Promise<Built> {
  const root = game(ground, config);
  const plugins = gwen({ root });
  const warnings: string[] = [];
  const built: Built = { failure: undefined, flag: undefined, warnings, workers: [], wasms: [] };
  try {
    const result = await build({
      root,
      configFile: false,
      mode: "production",
      logLevel: "silent",
      plugins,
      build: {
        write: false,
        minify: false,
        rollupOptions: {
          onLog(level, log) {
            if (level === "warn") warnings.push(log.message);
          },
        },
      },
    });
    const outputs = (Array.isArray(result) ? result : [result]).flatMap((group) =>
      "output" in group ? group.output : [],
    );
    const wanted = sha(readFileSync(bvhWasm));
    for (const item of outputs) {
      if (/^assets\/bvh-worker-[^/]+\.js$/.test(item.fileName)) built.workers.push(item.fileName);
      if (item.type === "asset" && sha(Buffer.from(item.source)) === wanted) {
        built.wasms.push(item.fileName);
      }
    }
  } catch (error) {
    built.failure = error;
  }
  built.flag = flagOf(plugins);
  return built;
}

/** The error codes of a failed build. Vite wraps plugin errors in an aggregate. */
function codesOf(failure: unknown): unknown[] {
  if (typeof failure !== "object" || failure === null) return [];
  const errors: unknown[] =
    "errors" in failure && Array.isArray(failure.errors) ? failure.errors : [failure];
  return errors.map((error) => {
    if (typeof error !== "object" || error === null) return undefined;
    if ("pluginCode" in error) return error.pluginCode;
    return "code" in error ? error.code : undefined;
  });
}

/** What a build without the mesh worker holds. */
const NONE = { failure: undefined, flag: false, workers: [], wasms: [] };

describe("physics3dMeshWorker in a build", { timeout: TIMEOUT }, () => {
  it.each([
    ["useMeshCollider imported", MESH_GAME],
    ["useMeshCollider auto-imported", actor("", `useStaticBody();\n  ${MESH}`)],
    ["usePhysics3D", actor(physics("usePhysics3D"), "usePhysics3D();")],
    ['inject("physics3d")', actor(USE_ENGINE, `useEngine().inject("physics3d");`)],
    [
      'optionalService(engine, "physics3d")',
      actor(
        `${USE_ENGINE}import { optionalService } from "@gwenjs/kit/plugin";\n`,
        `void optionalService(useEngine(), "physics3d").current;`,
      ),
    ],
    [
      "a key in a variable",
      actor(
        USE_ENGINE,
        `const keys = { physics: "physics3d" } as const;\n  useEngine().tryInject(keys.physics);`,
      ),
    ],
  ])("%s ships the mesh worker", async (_how, ground) => {
    const built = await buildGame(ground);
    expect(built.failure).toBeUndefined();
    expect(built.flag).toBe(true);
    expect(built.workers).toHaveLength(1);
    expect(built.wasms).toHaveLength(1);
  });

  it("no mesh ships no worker", async () => {
    const built = await buildGame(
      actor(
        physics("useStaticBody, useBoxCollider, onAnyContact"),
        "useStaticBody();\n  useBoxCollider({ w: 1, h: 1, d: 1 });\n  onAnyContact(() => {});",
      ),
    );
    expect(built).toMatchObject(NONE);
  });

  it("off with a service reach warns", async () => {
    const reaches = [
      ["usePhysics3D", actor(physics("usePhysics3D"), "usePhysics3D();")],
      ['inject("physics3d")', actor(USE_ENGINE, `useEngine().inject("physics3d");`)],
    ] as const;
    for (const [how, ground] of reaches) {
      const built = await buildGame(ground, "features: { physics3dMeshWorker: false }");
      expect([how, built]).toMatchObject([how, NONE]);
      const warned = built.warnings.filter((text) =>
        text.includes(`"physics3dMeshWorker" is false`),
      );
      expect([how, warned]).toEqual([how, [expect.stringContaining("src/ground.ts:")]]);
    }
  });

  it("off with a mesh fails", async () => {
    const built = await buildGame(MESH_GAME, "features: { physics3dMeshWorker: false }");
    expect(codesOf(built.failure)).toEqual(["VITE:FEATURE_OFF"]);
  });
});
