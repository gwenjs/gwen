/**
 * @file `physics3d:bvh-prebake` through the pipeline of `gwen()` and the real 3D module.
 *
 * The fixture `.glb` files have 4 bytes, which the real build tools reject, so the baker is a
 * stand-in installed with `_setBuildToolsLoader`. It repeats `bakeBody` of
 * the old vite fixture test and counts its calls per mesh name and
 * glb content. Fixtures are read from disk, never imported.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer as createHttpServer, request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build, createServer, type Plugin } from "vite";
import { afterEach, expect, it } from "vitest";
import type { GwenKit, GwenSourceTransform } from "@gwenjs/schema";
import { gwen } from "@gwenjs/vite";
import physicsModule from "../src/module.js";
import type { Physics3DConfig } from "../src/types/config";
import { _setBuildToolsLoader, physics3dVitePlugin } from "../src/vite-plugin.js";
import { localVitePlugin } from "./support/local-vite-plugin";

const CODE = "PHYSICS3D:BVH_PREBAKE_FAILED";
const UNIT = "physics3d:bvh-prebake";
const SPECIFIER = "@gwenjs/physics3d";
const fixturesRoot = fileURLToPath(new URL("./fixtures/bvh-prebake/", import.meta.url));
const srcRoot = fileURLToPath(new URL("../src/", import.meta.url));
const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));

const parents: string[] = [];

afterEach(() => {
  _setBuildToolsLoader(async () => ({ build_bvh_from_glb: () => new Uint8Array([0]) }));
  for (const parent of parents.splice(0)) rmSync(parent, { recursive: true, force: true });
});

/** Bytes the fixture baker returns for one glb and mesh name. */
function bakeBody(glb: Uint8Array, mesh: string | undefined): Uint8Array {
  const meshBytes = new TextEncoder().encode(mesh ?? "");
  const body = new Uint8Array(5 + meshBytes.length + glb.length);
  body.set([0x62, 0x76, 0x68, 0, meshBytes.length]);
  body.set(meshBytes, 5);
  body.set(glb, 5 + meshBytes.length);
  return body;
}

/** Installs the baker. The map counts the calls per mesh name and glb content. */
function installBaker(): Map<string, number> {
  const calls = new Map<string, number>();
  _setBuildToolsLoader(async () => ({
    build_bvh_from_glb: (glb: Uint8Array, mesh?: string) => {
      const key = `${mesh ?? ""}\0${Buffer.from(glb).toString("hex")}`;
      calls.set(key, (calls.get(key) ?? 0) + 1);
      return bakeBody(glb, mesh);
    },
  }));
  return calls;
}

/** The build transforms the real physics3d module registers, through a recording kit. */
function moduleUnits(options: Physics3DConfig): GwenSourceTransform[] {
  const units: GwenSourceTransform[] = [];
  const kit: GwenKit = {
    addPlugin() {},
    addAutoImports() {},
    addVitePlugin() {},
    addSourceTransform(unit) {
      units.push(unit);
    },
    extendViteConfig() {},
    useFeature() {},
    hook() {},
    options: {},
  };
  physicsModule.setup(options, kit);
  return units;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** The pipeline of `gwen()`, with the units registered the way the loaded module does. */
function pipelineWith(units: readonly GwenSourceTransform[]): Plugin {
  const found = gwen().find((plugin) => plugin.name === "gwen:transform-pipeline");
  if (found === undefined) throw new Error("gwen:transform-pipeline is absent");
  const pipeline = localVitePlugin(found);
  const api: unknown = pipeline.api;
  const register: unknown = isRecord(api) ? api["registerKit"] : undefined;
  if (typeof register !== "function") throw new Error("registerKit is absent from the pipeline");
  for (const unit of units) register.call(api, unit);
  return pipeline;
}

function unitNames(pipeline: Plugin): string[] {
  const api: unknown = pipeline.api;
  const names = isRecord(api) ? api["names"] : undefined;
  return Array.isArray(names)
    ? names.filter((name): name is string => typeof name === "string")
    : [];
}

interface Built {
  /** The code of each input after the pipeline, by file name. */
  readonly codes: ReadonlyMap<string, string>;
  /** File names of the emitted assets. */
  readonly assets: readonly string[];
}

/** One real Vite build. A tap after the pipeline reads each module the pipeline returned. */
async function buildInputs(
  root: string,
  inputs: readonly string[],
  units: readonly GwenSourceTransform[],
): Promise<Built> {
  const codes = new Map<string, string>();
  const assets: string[] = [];
  const tap: Plugin = {
    name: "test:tap-bvh-prebake",
    enforce: "pre",
    transform(code, id) {
      for (const input of inputs) if (id.endsWith(input)) codes.set(input, code);
      return null;
    },
    generateBundle(_options, bundle) {
      for (const file of Object.values(bundle))
        if (file.type === "asset") assets.push(file.fileName);
    },
  };
  await build({
    configFile: false,
    root,
    logLevel: "silent",
    plugins: [pipelineWith(units), tap],
    build: {
      write: false,
      minify: false,
      rollupOptions: {
        input: inputs.map((input) => join(root, input)),
        external: (id: string) => !id.startsWith(".") && !isAbsolute(id),
      },
    },
  });
  return { codes, assets };
}

interface Case {
  readonly name: string;
  readonly dir: string;
  readonly input: string;
  readonly output: string | undefined;
  readonly errorCode: string | undefined;
}

function readCases(): Case[] {
  const found: Case[] = [];
  for (const entry of readdirSync(fixturesRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = join(fixturesRoot, entry.name);
    const input = existsSync(join(dir, "input.tsx")) ? "input.tsx" : "input.ts";
    if (!existsSync(join(dir, input))) continue;
    const outputFile = input === "input.tsx" ? "output.tsx" : "output.ts";
    const output = existsSync(join(dir, outputFile))
      ? readFileSync(join(dir, outputFile), "utf8")
      : undefined;
    const errorFile = join(dir, "error.json");
    const parsed: unknown = existsSync(errorFile)
      ? JSON.parse(readFileSync(errorFile, "utf8"))
      : undefined;
    const code = isRecord(parsed) ? parsed["code"] : undefined;
    found.push({
      name: entry.name,
      dir,
      input,
      output,
      errorCode: typeof code === "string" ? code : undefined,
    });
  }
  return found.sort((left, right) => left.name.localeCompare(right.name));
}

const ASSET_NAME = /bvh-[0-9a-f]{8}\.bin/g;

function assetNamesIn(text: string): string[] {
  return [...new Set(text.match(ASSET_NAME) ?? [])].sort();
}

function visit(error: unknown, each: (record: Record<string, unknown>) => void): void {
  const seen = new Set<unknown>();
  const walkError = (current: unknown): void => {
    if (!isRecord(current) || seen.has(current)) return;
    seen.add(current);
    each(current);
    walkError(current["cause"]);
    const nested = current["errors"];
    if (Array.isArray(nested)) for (const item of nested) walkError(item);
  };
  walkError(error);
}

function errorCodes(error: unknown): string[] {
  const codes: string[] = [];
  visit(error, (record) => {
    if (typeof record["code"] === "string") codes.push(record["code"]);
  });
  return codes;
}

function errorText(error: unknown): string {
  const parts: string[] = [];
  visit(error, (record) => {
    if (typeof record["message"] === "string") parts.push(record["message"]);
  });
  return parts.join("\n");
}

async function failure(pending: Promise<unknown>): Promise<unknown> {
  try {
    await pending;
  } catch (caught) {
    return caught;
  }
  return undefined;
}

function project(files: Record<string, string | Uint8Array>): string {
  const parent = mkdtempSync(join(tmpdir(), "gwen-bvh-output-"));
  parents.push(parent);
  for (const [rel, data] of Object.entries(files)) {
    const full = join(parent, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, data);
  }
  return parent;
}

it("bvhPrebake registers physics3d:bvh-prebake once, and off registers none", () => {
  const on = moduleUnits({ vite: { bvhPrebake: true } }).map((unit) => unit.name);
  expect(on.filter((name) => name === UNIT)).toHaveLength(1);
  expect(on).not.toContain("gwen:bvh-prebake");
  const unitsOff = [{}, { vite: {} }, { vite: { bvhPrebake: false } }];
  for (const options of unitsOff) {
    const names = moduleUnits(options).map((unit) => unit.name);
    expect(names.filter((name) => name.endsWith(":bvh-prebake"))).toEqual([]);
  }
});

it("the prebake unit alone bakes mesh calls behind a barrel export star", async () => {
  const glb = new Uint8Array([1, 2, 3, 4]);
  const root = project({
    "barrel.ts": `export * from "${SPECIFIER}";\n`,
    "input.ts": `import { preloadMeshCollider, useMeshCollider } from "./barrel";
export const mesh = useMeshCollider("./x.glb");
export const url = preloadMeshCollider("./x.glb");
`,
    "x.glb": glb,
  });
  installBaker();
  const alone = moduleUnits({ vite: { bvhPrebake: true } }).filter((unit) => unit.name === UNIT);
  const built = await buildInputs(root, ["input.ts"], alone);
  const code = built.codes.get("input.ts") ?? "";
  expect(code).toContain("useMeshCollider({ __bvhUrl: import.meta.env.BASE_URL + ");
  expect(code).toContain("preloadMeshCollider(import.meta.env.BASE_URL + ");
});

it("every fixture output and asset name equals output.ts", async () => {
  const cases = readCases().filter((item) => item.output !== undefined);
  expect(cases).toHaveLength(27);
  for (const item of cases) {
    installBaker();
    const built = await buildInputs(
      item.dir,
      [item.input],
      moduleUnits({ vite: { bvhPrebake: true } }),
    );
    const output = item.output ?? "";
    expect(built.codes.get(item.input), item.name).toBe(output);
    const emitted = built.assets.filter((file) => /^bvh-[0-9a-f]{8}\.bin$/.test(file)).sort();
    expect(emitted, item.name).toEqual(assetNamesIn(output));
  }
  // `var` rows stay strings: lint bans `var` in a fixture file. Each negative stays as written.
  const vars: readonly (readonly [string, string])[] = [
    ["a var binding", `var p = "./a.glb";\nexport const a = useMeshCollider(p);\n`],
    [
      "a var in a nested block",
      `const p = "./a.glb";\nexport function f() {\n  { var p = "./gone.glb"; }\n  return useMeshCollider(p);\n}\n`,
    ],
    [
      "a var in a for loop",
      `const p = "./a.glb";\nexport function f() {\n  for (var p = "./gone.glb"; false;) {}\n  return useMeshCollider(p);\n}\n`,
    ],
    [
      "a var in an if",
      `const p = "./a.glb";\nexport function f() {\n  if (c) { var p = "./gone.glb"; }\n  return useMeshCollider(p);\n}\n`,
    ],
    [
      "a destructured var in a nested block",
      `const p = "./a.glb";\nexport function f() {\n  { var { p } = o; }\n  return useMeshCollider(p);\n}\n`,
    ],
  ];
  const head = `import { useMeshCollider } from "${SPECIFIER}";\nexport const anchor = "./anchor.glb";\nexport const ok = useMeshCollider(`;
  const glbs = join(fixturesRoot, "const-negatives");
  for (const [name, negative] of vars) {
    const root = project({
      "anchor.glb": readFileSync(join(glbs, "anchor.glb")),
      "a.glb": readFileSync(join(glbs, "a.glb")),
      "input.ts": `${head}anchor);\n${negative}`,
    });
    installBaker();
    const built = await buildInputs(
      root,
      ["input.ts"],
      moduleUnits({ vite: { bvhPrebake: true } }),
    );
    const url = 'import.meta.env.BASE_URL + "bvh-d2cbac40.bin"';
    expect(built.codes.get("input.ts"), name).toBe(`${head}{ __bvhUrl: ${url} });\n${negative}`);
    expect(
      built.assets.filter((file) => /^bvh-[0-9a-f]{8}\.bin$/.test(file)),
      name,
    ).toHaveLength(1);
  }
});

it("a missing glb raises the PHYSICS3D code the fixture names", async () => {
  const cases = readCases().filter((item) => item.errorCode !== undefined);
  expect(cases.map((item) => item.name)).toEqual(["absent-file", "absent-preload"]);
  for (const item of cases) {
    expect(item.errorCode, item.name).toBe(CODE);
    installBaker();
    const error = await failure(
      buildInputs(item.dir, [item.input], moduleUnits({ vite: { bvhPrebake: true } })),
    );
    expect(error, item.name).toBeDefined();
    expect(errorCodes(error), item.name).toContain(CODE);
    expect(errorCodes(error), item.name).not.toContain("VITE:BVH_PREBAKE_FAILED");
    const callee = readFileSync(join(item.dir, item.input), "utf8").includes("preloadMeshCollider(")
      ? "preloadMeshCollider"
      : "useMeshCollider";
    expect(errorText(error), item.name).toContain(
      `${callee}: ${join(item.dir, "gone.glb")} does not exist.`,
    );
  }
});

it("two modules sharing one glb bake once and a second build is equal", async () => {
  const glb = new Uint8Array([1, 2, 3, 4]);
  const twice = `import { useMeshCollider } from "${SPECIFIER}";
export const first = useMeshCollider("./x.glb");
export const again = useMeshCollider("./x.glb");
`;
  const once = `import { preloadMeshCollider } from "${SPECIFIER}";
export const url = preloadMeshCollider("./x.glb");
`;
  const root = project({ "a.ts": twice, "b.ts": once, "x.glb": glb });
  const units = moduleUnits({ vite: { bvhPrebake: true } });
  const calls = installBaker();
  const first = await buildInputs(root, ["a.ts", "b.ts"], units);
  const key = `\0${Buffer.from(glb).toString("hex")}`;
  const names = assetNamesIn(first.codes.get("a.ts") ?? "");
  expect(names).toHaveLength(1);
  const name = names[0];
  expect(assetNamesIn(first.codes.get("b.ts") ?? "")).toEqual([name]);
  expect(first.assets.filter((file) => file === name)).toHaveLength(1);
  // Three calls in two modules, one glb: one bake, even though the modules build at once.
  expect(calls.get(key)).toBe(1);
  const second = await buildInputs(root, ["a.ts", "b.ts"], units);
  expect(second.codes.get("a.ts")).toBe(first.codes.get("a.ts"));
  expect(second.codes.get("b.ts")).toBe(first.codes.get("b.ts"));
  expect([...second.assets].sort()).toEqual([...first.assets].sort());
  expect(calls.get(key)).toBe(1);
});

function getBytes(port: number, path: string): Promise<{ status: number; body: Uint8Array }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ hostname: "127.0.0.1", port, path }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () =>
        resolve({ status: res.statusCode ?? 0, body: new Uint8Array(Buffer.concat(chunks)) }),
      );
    });
    req.on("error", reject);
    req.end();
  });
}

it("physics3dVitePlugin registered twice registers no unit", async () => {
  const glb = new Uint8Array([1, 2, 3, 4]);
  const source = `import { useMeshCollider } from "${SPECIFIER}";
export const anchor = useMeshCollider("./x.glb");
`;
  const root = project({
    "src/game.ts": source,
    "src/x.glb": glb,
    "src/physics-stub.ts": "export function useMeshCollider() {}\n",
  });
  const serve = async (
    units: readonly GwenSourceTransform[],
    run: (names: string[], code: string, port: number) => Promise<void>,
  ): Promise<void> => {
    const pipeline = pipelineWith(units);
    const server = await createServer({
      configFile: false,
      root,
      logLevel: "silent",
      appType: "custom",
      plugins: [
        pipeline,
        physics3dVitePlugin({ bvhPrebake: true }),
        physics3dVitePlugin({ bvhPrebake: true }),
      ],
      resolve: { alias: [{ find: SPECIFIER, replacement: join(root, "src", "physics-stub.ts") }] },
      server: { middlewareMode: true, hmr: false, fs: { strict: false } },
    });
    const http = createHttpServer(server.middlewares);
    try {
      const result = await server.transformRequest("/src/game.ts");
      await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", () => resolve()));
      const address = http.address();
      if (address === null || typeof address === "string") throw new Error("no http port");
      await run(unitNames(pipeline), result?.code ?? "", address.port);
    } finally {
      http.close();
      await server.close();
    }
  };
  installBaker();
  await serve([], async (names, code) => {
    expect(names.filter((name) => name.includes("bvh-prebake"))).toEqual([]);
    expect(code).toContain('useMeshCollider("./x.glb")');
  });
  installBaker();
  await serve(moduleUnits({ vite: { bvhPrebake: true } }), async (names, code, port) => {
    expect(names.filter((name) => name.includes("bvh-prebake"))).toEqual([UNIT]);
    const [name] = assetNamesIn(code);
    expect(name).toBeDefined();
    const served = await getBytes(port, `/${name ?? ""}`);
    expect(served.status).toBe(200);
    expect([...served.body]).toEqual([...bakeBody(glb, undefined)]);
  });
});

it("no prebake source under physics3d src names @gwenjs/vite", () => {
  const files = [join(srcRoot, "vite-plugin.ts"), join(srcRoot, "module.ts")];
  const transforms = join(srcRoot, "transforms");
  if (existsSync(transforms)) {
    for (const file of readdirSync(transforms)) {
      if (file.endsWith(".ts")) files.push(join(transforms, file));
    }
  }
  // An import, an export-from or a dynamic import, outside comments. A hint string or a JSDoc
  // example may say it.
  const specifier =
    /\bfrom\s*["']@gwenjs\/vite|\bimport\s*\(\s*["']@gwenjs\/vite|\bimport\s*["']@gwenjs\/vite/;
  for (const file of files) {
    const code = readFileSync(file, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");
    expect(code, file.slice(repoRoot.length)).not.toMatch(specifier);
  }
});

it("the pages name PHYSICS3D:BVH_PREBAKE_FAILED in EN and FR", () => {
  const pages = [
    "docs/api/errors.md",
    "docs/fr/api/errors.md",
    "docs/advanced/build-pipeline.md",
    "docs/fr/advanced/build-pipeline.md",
  ];
  for (const page of pages) {
    const text = readFileSync(join(repoRoot, page), "utf8");
    if (page.endsWith("errors.md")) {
      expect(text, page).toContain(
        "### PHYSICS3D:BVH_PREBAKE_FAILED {#physics3d-bvh-prebake-failed}",
      );
    } else {
      expect(text, page).toContain(`| \`${UNIT}\` |`);
      expect(text, page).not.toContain("| `gwen:bvh-prebake` |");
    }
  }
});

it("the errors pages name a bake tool that cannot start in EN and FR", () => {
  const pages = [
    {
      page: "docs/api/errors.md",
      cause: [
        "is not on disk",
        "or baking it throws",
        "cannot start",
        "the message says so",
        "`cause` holds the load error",
      ],
      fix: [
        "check the path relative to the importing file",
        "export the mesh as triangles",
        "install @gwenjs/physics3d again",
      ],
    },
    {
      page: "docs/fr/api/errors.md",
      cause: [
        "n'est pas sur le disque",
        "ou le calcul lève",
        "ne peut pas démarrer",
        "le message le dit",
        "`cause` garde l'erreur de chargement",
      ],
      fix: [
        "vérifiez le chemin par rapport au fichier qui importe",
        "exportez le maillage en triangles",
        "réinstallez @gwenjs/physics3d",
      ],
    },
  ];
  for (const { page, cause, fix } of pages) {
    const text = readFileSync(join(repoRoot, page), "utf8");
    const entry = text.split(`### ${CODE} `)[1]?.split("\n###")[0] ?? "";
    const [causeText = "", fixText = ""] = entry.toLowerCase().split(" fix. ");
    for (const phrase of cause) expect(causeText, page).toContain(phrase);
    for (const phrase of fix) expect(fixText, page).toContain(phrase);
  }
});
