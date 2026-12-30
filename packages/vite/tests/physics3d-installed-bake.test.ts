/** `@gwenjs/physics3d` installed from its `npm pack` tarball bakes in a game, in the build and in dev. */

import { execFile, execFileSync } from "node:child_process";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  CHILD,
  childEnv,
  configOf,
  extract,
  installGame,
  packPhysics3D,
  physics3dDir,
  SCENE,
  tarEntries,
  TERRAIN_GLB,
} from "./physics3d-installed-app";
import type { Answer, Step } from "./browser/installed-bake-child";

const CODE = "PHYSICS3D:BVH_PREBAKE_FAILED";
const BUILD: Step = { kind: "build" };
const DEV: Step = { kind: "dev" };
const TIMEOUT = 180_000;

let base = "";
let tarball = "";
beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "gwen-physics3d-bake-")));
  tarball = packPhysics3D(join(base, "pack"));
}, TIMEOUT);
afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

function game(): { root: string; installed: string } {
  const root = mkdtempSync(join(base, "game-"));
  return { root, installed: installGame(root, tarball) };
}

/** Runs the steps in one new `node` process. */
async function play(root: string, ...steps: Step[]): Promise<Answer[]> {
  const folder = mkdtempSync(join(base, "run-"));
  const request = join(folder, "request.json");
  const answer = join(folder, "answer.json");
  writeFileSync(request, JSON.stringify({ root, steps }));
  await promisify(execFile)(process.execPath, [CHILD, request, answer], {
    cwd: root,
    env: childEnv(),
  });
  const answers: Answer[] = JSON.parse(readFileSync(answer, "utf8"));
  return answers;
}

/** The baked files of an answer. */
function baked(answer: Answer | undefined): Array<{ name: string; magic: string; data: string }> {
  return (answer?.files ?? [])
    .filter((file) => /^bvh-[0-9a-f]{8}\.bin$/.test(basename(file.name)))
    .map((file) => ({
      name: file.name,
      magic: Buffer.from(file.data, "base64").subarray(0, 4).toString("latin1"),
      data: file.data,
    }));
}

const filesOf = (folder: string): string[] =>
  readdirSync(folder, { recursive: true, encoding: "utf8" }).map((file) => join(folder, file));

const wasmOf = (installed: string): string | undefined =>
  filesOf(join(installed, "dist")).find((file) => basename(file) === "gwen_core_bg.wasm");

/** The output files that carry `mark`, as bytes or as base64 text. */
function carriers(answer: Answer | undefined, mark: Buffer): string[] {
  const marks = [mark, Buffer.from(mark.toString("base64"))];
  return (answer?.files ?? [])
    .filter((file) => {
      const data = Buffer.from(file.data, "base64");
      return marks.some((each) => data.includes(each));
    })
    .map((file) => file.name);
}

/** The line of the Node glue that reads its wasm: no browser code holds it. */
const GLUE = Buffer.from("__dirname}/gwen_core_bg.wasm");

/**
 * The output files that may hold the wasm of the tool. The browser BVH worker ships the same bytes in
 * a build of GWEN with no `wasm-opt`, and other bytes with it: only in the first case is its file one.
 */
function wasmPlaces(installed: string, tool: Buffer): unknown[] {
  const worker = filesOf(join(installed, "dist", "assets")).find((file) => file.endsWith(".wasm"));
  if (worker === undefined || !readFileSync(worker).equals(tool)) return [];
  return [expect.stringMatching(/^assets\/gwen_core_bg-[^/]+\.wasm$/)];
}

it("the packed tool bakes from another folder", () => {
  const entries = tarEntries(tarball);
  expect(entries.filter((entry) => entry.includes("build-tools/"))).toEqual([]);
  const wasms = entries.filter((entry) => /^package\/dist\/(.+\/)?gwen_core_bg\.wasm$/.test(entry));
  expect(wasms).toHaveLength(1);
  const beside = dirname(wasms[0] ?? "");
  const glues = entries.filter((entry) => dirname(entry) === beside && entry.endsWith(".cjs"));
  expect(glues).toHaveLength(1);
  const extracted = mkdtempSync(join(base, "extracted-"));
  extract(tarball, extracted);
  const elsewhere = mkdtempSync(join(base, "elsewhere-"));
  writeFileSync(join(elsewhere, "terrain.glb"), TERRAIN_GLB);
  const script = `const [glue, glb] = process.argv.slice(1);
const bytes = require(glue).build_bvh_from_glb(require("node:fs").readFileSync(glb));
process.stdout.write(Buffer.from(bytes).subarray(0, 4));`;
  const glue = join(extracted, (glues[0] ?? "").slice("package/".length));
  const magic = execFileSync(process.execPath, ["-e", script, glue, "terrain.glb"], {
    cwd: elsewhere,
    encoding: "utf8",
  });
  expect(magic).toBe("GBVH");
});

it(
  "an installed build emits one GBVH file",
  async () => {
    const { root, installed } = game();
    const [built] = await play(root, BUILD);
    expect(built?.failure).toBeNull();
    expect(baked(built).map((file) => file.magic)).toEqual(["GBVH"]);
    expect(carriers(built, GLUE)).toEqual([]);
    const tool = readFileSync(wasmOf(installed) ?? "");
    expect(carriers(built, tool)).toEqual(wasmPlaces(installed, tool));
  },
  TIMEOUT,
);

it(
  "installed dev serves the build bytes",
  async () => {
    const { root } = game();
    const [served] = await play(root, DEV);
    expect(served?.failure).toBeNull();
    const [built] = await play(root, BUILD);
    expect(baked(served).map((file) => file.magic)).toEqual(["GBVH"]);
    expect(baked(served)).toEqual(baked(built));
  },
  TIMEOUT,
);

it(
  "without its wasm the tool could not start",
  async () => {
    const { root, installed } = game();
    const wasm = wasmOf(installed);
    if (wasm !== undefined) rmSync(wasm);
    const [built] = await play(root, BUILD);
    expect(built?.failure?.message).toContain("The bake tool of @gwenjs/physics3d could not start");
    expect(built?.failure?.message).not.toContain("triangles");
    expect(built?.failure?.code).toBe(CODE);
    expect(built?.failure?.hint).toContain("Install @gwenjs/physics3d again");
    expect(built?.failure?.cause.code).toBe("ENOENT");
    expect(basename(built?.failure?.cause.path ?? "")).toBe("gwen_core_bg.wasm");
  },
  TIMEOUT,
);

it(
  "a failed tool load is tried again",
  async () => {
    const { root, installed } = game();
    const wasm = wasmOf(installed);
    const away = `${wasm}.away`;
    const steps: Step[] =
      wasm === undefined
        ? [BUILD, BUILD]
        : [
            { kind: "move", from: wasm, to: away },
            BUILD,
            { kind: "move", from: away, to: wasm },
            BUILD,
          ];
    const [down, up] = await play(root, ...steps);
    expect(down?.failure?.message).toContain("could not start");
    expect(up?.failure).toBeNull();
    expect(baked(up).map((file) => file.magic)).toEqual(["GBVH"]);
  },
  TIMEOUT,
);

it(
  "a wrong glb keeps the triangles hint",
  async () => {
    const { root } = game();
    writeFileSync(join(root, "src", "scenes", "terrain.glb"), "not a glb file");
    const [built] = await play(root, BUILD);
    expect(built?.failure?.cause.message).toMatch(/^GLB parse error: /);
    expect(built?.failure?.code).toBe(CODE);
    expect(built?.failure?.message).toContain("BVH pre-bake failed for ./terrain.glb.");
    expect(built?.failure?.hint).toBe("Export the mesh as triangles; see the physics3d docs.");
  },
  TIMEOUT,
);

it(
  "the tool loads at a first bake only",
  async () => {
    const { root, installed } = game();
    const wasm = wasmOf(installed);
    const intact = wasm === undefined ? Buffer.from("no wasm") : readFileSync(wasm);
    const glues = filesOf(join(installed, "dist")).filter((file) =>
      /^gwen_core.*\.[cm]?js$/.test(basename(file)),
    );
    expect(glues.length).toBeGreaterThan(0);
    for (const glue of glues) writeFileSync(glue, 'throw new Error("the glue was loaded");\n');

    const [bakes] = await play(root, BUILD);
    expect(bakes?.failure?.message).toContain("could not start");
    expect(bakes?.failure?.cause.message).toBe("the glue was loaded");

    // Option off: the `.glb` call stays in the code, and nothing reads the tool.
    writeFileSync(join(root, "gwen.config.ts"), configOf(false));
    const off = await play(root, BUILD, DEV);
    expect(off.map((answer) => answer.failure)).toEqual([null, null]);
    expect(carriers(off[0], GLUE)).toEqual([]);
    expect(carriers(off[0], Buffer.from("the glue was loaded"))).toEqual([]);
    expect(carriers(off[0], intact)).toEqual(wasmPlaces(installed, intact));

    // Option on, no `.glb` call.
    writeFileSync(join(root, "gwen.config.ts"), configOf(true));
    const triangle = `{ vertices: new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]), indices: new Uint32Array([0, 1, 2]) }`;
    writeFileSync(
      join(root, "src", "scenes", "main.ts"),
      SCENE.replace('"./terrain.glb"', triangle),
    );
    const unused = await play(root, BUILD, DEV);
    expect(unused.map((answer) => answer.failure)).toEqual([null, null]);
    expect(baked(unused[0])).toEqual([]);
  },
  TIMEOUT,
);

it(
  "two processes bake the same bytes",
  async () => {
    const { root } = game();
    const [first] = await play(root, BUILD);
    const [second] = await play(root, BUILD);
    expect(baked(first).map((file) => file.magic)).toEqual(["GBVH"]);
    expect(baked(second)).toEqual(baked(first));
  },
  TIMEOUT,
);

it(
  "sources and packed package bake alike",
  async () => {
    const packed = game();
    const sources = game();
    // The installed module bakes nothing here, and its tool is gone: these bytes are of the sources.
    writeFileSync(join(sources.root, "gwen.config.ts"), configOf(false));
    const installedWasm = wasmOf(sources.installed);
    if (installedWasm !== undefined) rmSync(installedWasm);
    const [fromPackage] = await play(packed.root, BUILD);
    const [fromSources] = await play(sources.root, {
      kind: "build",
      sources: join(physics3dDir, "src", "vite-plugin.ts"),
    });
    expect(baked(fromPackage).map((file) => file.magic)).toEqual(["GBVH"]);
    expect(fromSources?.failure).toBeNull();
    expect(baked(fromSources)).toEqual(baked(fromPackage));
  },
  TIMEOUT,
);
