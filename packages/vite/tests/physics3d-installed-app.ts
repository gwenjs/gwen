/**
 * A temporary game outside of the repository with `@gwenjs/physics3d` installed from the tarball of
 * `npm pack`. Its terrain is a `.glb` that the build bakes. Vitest and Playwright both use it.
 */

import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const packagesDir = fileURLToPath(new URL("../../", import.meta.url));
export const repoDir = join(packagesDir, "..");
export const CHILD = fileURLToPath(new URL("./browser/installed-bake-child.ts", import.meta.url));
export const physics3dDir = join(packagesDir, "physics3d");

/** The top of the terrain, the radius of the ball, and where the ball starts above it. */
export const GROUND_Y = 7.5;
export const RADIUS = 0.5;
export const START = { x: 40, y: 12, z: -25 };

/** A flat square of 20 m around `START`, at the height `GROUND_Y`. */
const TERRAIN_POSITIONS = [
  [30, GROUND_Y, -35],
  [50, GROUND_Y, -35],
  [50, GROUND_Y, -15],
  [30, GROUND_Y, -15],
].flat();
const TERRAIN_INDICES = [0, 2, 1, 0, 3, 2];

function padded(bytes: Uint8Array, fill: number): Uint8Array {
  const whole = new Uint8Array(Math.ceil(bytes.length / 4) * 4).fill(fill);
  whole.set(bytes);
  return whole;
}

/** A GLB with one triangle mesh. */
function glbOf(positions: readonly number[], indices: readonly number[]): Uint8Array {
  const points = new Uint8Array(new Float32Array(positions).buffer);
  const faces = new Uint8Array(new Uint32Array(indices).buffer);
  const axis = (offset: number): number[] => positions.filter((_, i) => i % 3 === offset);
  const json = {
    asset: { version: "2.0" },
    buffers: [{ byteLength: points.length + faces.length }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: points.length },
      { buffer: 0, byteOffset: points.length, byteLength: faces.length },
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: positions.length / 3,
        type: "VEC3",
        min: [0, 1, 2].map((i) => Math.min(...axis(i))),
        max: [0, 1, 2].map((i) => Math.max(...axis(i))),
      },
      { bufferView: 1, componentType: 5125, count: indices.length, type: "SCALAR" },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
  };
  const text = padded(new TextEncoder().encode(JSON.stringify(json)), 0x20);
  const blob = padded(Buffer.concat([points, faces]), 0);
  const glb = Buffer.alloc(12 + 8 + text.length + 8 + blob.length);
  glb.write("glTF", 0);
  glb.writeUInt32LE(2, 4);
  glb.writeUInt32LE(glb.length, 8);
  glb.writeUInt32LE(text.length, 12);
  glb.write("JSON", 16);
  glb.set(text, 20);
  glb.writeUInt32LE(blob.length, 20 + text.length);
  glb.write("BIN\0", 24 + text.length);
  glb.set(blob, 28 + text.length);
  return glb;
}

export const TERRAIN_GLB = glbOf(TERRAIN_POSITIONS, TERRAIN_INDICES);

/** The scene: a terrain from a `.glb`, then a ball that falls on it once the collider is there. */
export const SCENE = `import { useEngine } from "@gwenjs/core";
import { defineActor, definePrefab, useActor, useEntityId } from "@gwenjs/core/actor";
import { defineScene, onEnter } from "@gwenjs/core/scene";
import { onUpdate } from "@gwenjs/core/system";
import {
  useDynamicBody,
  useMeshCollider,
  usePhysics3D,
  useSphereCollider,
  useStaticBody,
} from "@gwenjs/physics3d";

let terrainReady: Promise<void> | undefined;

const Terrain = defineActor(definePrefab([]), () => {
  useStaticBody();
  terrainReady = useMeshCollider("./terrain.glb").ready;
  return {};
});

const Ball = defineActor(definePrefab([]), () => {
  useDynamicBody({ initialPosition: ${JSON.stringify(START)} });
  useSphereCollider({ radius: ${RADIUS} });
  const physics = usePhysics3D();
  const id = useEntityId();
  onUpdate(() => {
    const body = physics.getBodyState(id);
    if (body !== undefined) {
      const { x, y, z } = body.position;
      globalThis.__ball = { x, y, z, vy: body.linearVelocity.y };
    }
  });
  return {};
});

export const Main = defineScene("main", () => {
  const engine = useEngine();
  const terrain = useActor(Terrain);
  const ball = useActor(Ball);
  onEnter(() => {
    terrain.spawn();
    void terrainReady?.then(() => engine.run(() => ball.spawn()));
  });
});
`;

export function configOf(bvhPrebake: boolean, physics3d = "@gwenjs/physics3d/module"): string {
  return `import { defineConfig } from "@gwenjs/app";
import physics3d from ${JSON.stringify(physics3d)};

export default defineConfig({
  mainScene: "main",
  modules: [physics3d({ vite: { bvhPrebake: ${bvhPrebake} } })],
});
`;
}

/** `npm pack` of the built physics3d package. Returns the tarball, written into `into`. */
export function packPhysics3D(into: string): string {
  mkdirSync(into, { recursive: true });
  execFileSync("npm", ["pack", "--ignore-scripts", "--offline", "--pack-destination", into], {
    cwd: physics3dDir,
    stdio: "pipe",
  });
  const [name] = readdirSync(into).filter((entry) => entry.endsWith(".tgz"));
  if (name === undefined) throw new Error("npm pack wrote no tarball");
  return join(into, name);
}

export function tarEntries(tarball: string): string[] {
  return execFileSync("tar", ["-tzf", tarball], { encoding: "utf8" }).split("\n").filter(Boolean);
}

/** The environment of the plain `node` that runs the game: nothing of the test runner. */
export function childEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: "development" };
  for (const name of Object.keys(env)) if (/^(VITEST|PLAYWRIGHT|PW_)/.test(name)) delete env[name];
  return env;
}

export function extract(tarball: string, into: string): void {
  mkdirSync(into, { recursive: true });
  execFileSync("tar", ["-xzf", tarball, "-C", into, "--strip-components=1"]);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function dependencyNames(): string[] {
  const manifest: unknown = JSON.parse(readFileSync(join(physics3dDir, "package.json"), "utf8"));
  if (!isRecord(manifest)) return [];
  return ["dependencies", "peerDependencies"].flatMap((field) => {
    const value = manifest[field];
    return isRecord(value) ? Object.keys(value) : [];
  });
}

/**
 * Writes the game into `app`: its sources, links to the workspace packages, and physics3d extracted
 * from `tarball`. Returns the folder of the installed physics3d.
 */
export function installGame(app: string, tarball: string): string {
  const files: Record<string, string | Uint8Array> = {
    "package.json": JSON.stringify({ name: "installed-bake-game", private: true, type: "module" }),
    "index.html": `<!doctype html>
<html>
  <body>
    <script type="module" src="/@gwenjs/gwen-entry"></script>
  </body>
</html>
`,
    "gwen.config.ts": configOf(true),
    "src/scenes/main.ts": SCENE,
    "src/scenes/terrain.glb": TERRAIN_GLB,
  };
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(app, file)), { recursive: true });
    writeFileSync(join(app, file), content);
  }
  // Workspace packages are linked; any other dependency comes from the package's own install.
  const needed = new Set(["@gwenjs/app", "@gwenjs/core", "@gwenjs/vite", ...dependencyNames()]);
  needed.delete("@gwenjs/physics3d");
  for (const name of needed) {
    const target = name.startsWith("@gwenjs/")
      ? join(packagesDir, name.slice("@gwenjs/".length))
      : realpathSync(join(physics3dDir, "node_modules", name));
    mkdirSync(dirname(join(app, "node_modules", name)), { recursive: true });
    symlinkSync(target, join(app, "node_modules", name), "dir");
  }
  const installed = join(app, "node_modules", "@gwenjs", "physics3d");
  extract(tarball, installed);
  return installed;
}
