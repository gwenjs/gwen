/**
 * A real production `vite build` of one fixture app per engine variant, with the real `gwen()`
 * plugin. Run with `pnpm --filter @gwenjs/vite test:bundle` (vitest.bundle.config.ts): the default
 * config excludes this file. It needs the built `dist` of the `@gwenjs/*` packages and the WASM
 * artifacts (`pnpm build:ts`, `pnpm build:wasm`).
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { parseSync } from "oxc-parser";
import ts from "typescript";
import { createLogger, type InlineConfig, type Plugin } from "vite";
import { build } from "./isolated-server.js";
import { afterAll, describe, expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { BUILT_IN_UNITS } from "../src/pipeline/registry.js";
import { runPipeline } from "./transform-pipeline/helpers.js";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const variants = ["light", "physics2d", "physics3d"] as const;
type Variant = (typeof variants)[number];

interface Dist {
  out: string;
  /** Every file of the output directory, relative and posix-separated. */
  files: string[];
  js: string[];
  wasm: string[];
  /** Every `.js` chunk, joined. */
  text: string;
}

interface Budget {
  jsGzipBytes: number;
  wasmGzipBytes: number;
}

/** What only 3D transform code holds. */
const OPS_3D = [
  "transform3dAdd",
  "transform3dReadWorld",
  "transform3dSetPosition",
  "transform3dSetRotation",
  "transform3dSetScale",
  "transform3dMarkTeleport",
  "Transform3D",
] as const;

const coreWasm = (v: Variant): string =>
  path.join(repoRoot, "packages/core/wasm", v, "gwen_core_bg.wasm");
const bvhWasm = path.join(repoRoot, "packages/physics3d/wasm/bvh/gwen_core_bg.wasm");
/** `app-light` is read here. The 2D and 3D apps need those plugins, so integration holds them. */
const fixtureRoot = (v: Variant): string =>
  path.join(
    repoRoot,
    v === "light" ? "packages/vite/tests/fixtures" : "packages/integration/tests/fixtures",
    `app-${v}`,
  );
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gwen-bundle-"));

const ssrFixtures = ["app-ssr", "app-ssr-noexternal"] as const;
type SsrFixture = (typeof ssrFixtures)[number];
const ssrFixtureRoot = (name: SsrFixture): string =>
  path.join(repoRoot, "packages/vite/tests/fixtures", name);

afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  // An SSR output stays inside its fixture, where the external `@gwenjs/core` resolves.
  for (const name of ssrFixtures) {
    fs.rmSync(path.join(ssrFixtureRoot(name), "dist"), { recursive: true, force: true });
  }
});

const sha = (file: string): string =>
  createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const gzipBytes = (file: string): number => gzipSync(fs.readFileSync(file), { level: 9 }).length;

function walk(dir: string, base: string = dir): string[] {
  const files: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(full, base));
    else files.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return files;
}

const builds = new Map<Variant, Promise<Dist>>();

/** One build per variant: a failed build fails only the tests of that variant. */
function distOf(v: Variant): Promise<Dist> {
  const known = builds.get(v);
  if (known) return known;
  const made = buildVariant(v);
  builds.set(v, made);
  return made;
}

async function buildVariant(v: Variant): Promise<Dist> {
  for (const wasm of [coreWasm(v), bvhWasm]) {
    if (!fs.existsSync(wasm)) throw new Error(`run pnpm build:wasm first: ${wasm} is absent`);
  }
  const out = path.join(tmp, v);
  await build({
    root: fixtureRoot(v),
    configFile: false,
    plugins: gwen({ root: fixtureRoot(v) }),
    logLevel: "silent",
    mode: "production",
    build: { outDir: out, emptyOutDir: true, minify: true },
  });
  const files = walk(out);
  const js = files.filter((f) => f.endsWith(".js"));
  return {
    out,
    files,
    js,
    wasm: files.filter((f) => f.endsWith(".wasm")),
    text: js.map((f) => fs.readFileSync(path.join(out, f), "utf8")).join("\n"),
  };
}

interface SsrRun {
  /** Every warning the build logged. */
  warnings: string[];
  status: number | null;
  stdout: string;
  stderr: string;
}

/**
 * The `ssr` option is the only difference between the two SSR fixtures. `@gwenjs/core` is a
 * workspace link outside node_modules here, so Vite bundles it unless the build says otherwise.
 */
const ssrOptions: Record<SsrFixture, NonNullable<InlineConfig["ssr"]>> = {
  "app-ssr": { external: ["@gwenjs/core"] },
  "app-ssr-noexternal": { noExternal: ["@gwenjs/core"] },
};

const ssrRuns = new Map<SsrFixture, Promise<SsrRun>>();

/** One SSR build and one server run per fixture. */
function ssrRunOf(name: SsrFixture): Promise<SsrRun> {
  const known = ssrRuns.get(name);
  if (known) return known;
  const made = buildAndRunServer(name);
  ssrRuns.set(name, made);
  return made;
}

async function buildAndRunServer(name: SsrFixture): Promise<SsrRun> {
  const root = ssrFixtureRoot(name);
  const out = path.join(root, "dist/ssr");
  const warnings: string[] = [];
  const logger = createLogger("warn");
  logger.warn = (message) => {
    warnings.push(message);
  };
  await build({
    root,
    configFile: false,
    plugins: gwen(),
    customLogger: logger,
    mode: "production",
    ssr: ssrOptions[name],
    build: { ssr: "src/server.ts", outDir: out, emptyOutDir: true },
  });
  const run = spawnSync(process.execPath, [path.join(out, "server.js")], {
    encoding: "utf8",
    timeout: 60_000,
  });
  return { warnings, status: run.status, stdout: run.stdout, stderr: run.stderr };
}

/** The same function the library gate uses (scripts/check-wasm-size.mjs `allowedBudget`). */
async function loadAllowedBudget(): Promise<(baseline: number) => number> {
  const mod: unknown = await import(
    pathToFileURL(path.join(repoRoot, "scripts/check-wasm-size.mjs")).href
  );
  const allowed =
    typeof mod === "object" && mod !== null && "allowedBudget" in mod
      ? mod.allowedBudget
      : undefined;
  if (typeof allowed !== "function") throw new Error("allowedBudget is absent");
  return (baseline: number): number => {
    const value: unknown = allowed(baseline);
    if (typeof value !== "number") throw new Error("allowedBudget returned a non-number");
    return value;
  };
}

/** `stableGzipBytes` of `scripts/stable-gzip.mjs`: the gzip size of JS text without its wasm build hashes. */
async function loadStableGzip(): Promise<(text: string) => number> {
  const mod: unknown = await import(
    pathToFileURL(path.join(repoRoot, "scripts/stable-gzip.mjs")).href
  ).catch(() => ({}));
  const stable =
    typeof mod === "object" && mod !== null && "stableGzipBytes" in mod
      ? mod.stableGzipBytes
      : undefined;
  expect(typeof stable, "stableGzipBytes is exported by scripts/stable-gzip.mjs").toBe("function");
  return (text: string): number => {
    const value: unknown = typeof stable === "function" ? stable(text) : null;
    expect(typeof value, "stableGzipBytes returns a number").toBe("number");
    return typeof value === "number" ? value : Number.NaN;
  };
}

/** The same code as a build of another wasm: a different build id and different asset hashes. */
const withOtherWasmHashes = (code: string): string =>
  code
    .replace(/(\bbuildId["'`]?\s*:\s*["'`])[0-9a-f]{64}/g, `$1${"9f2c4be8a1d36705".repeat(4)}`)
    .replace(/(\/assets\/[\w.-]+?-)[A-Za-z0-9_-]{8}(\.(?:js|wasm|css))/g, "$1ZZZZZZZZ$2");

/** A failure names the marker: `[marker, found]` against `[marker, expected]`. */
function expectMarkers(text: string, markers: readonly string[], expected: boolean): void {
  for (const marker of markers) {
    expect([marker, text.includes(marker)]).toEqual([marker, expected]);
  }
}

const baseName = (file: string): string => path.posix.basename(file);
const gzipSum = (dist: Dist, files: string[]): number =>
  files.reduce((sum, f) => sum + gzipBytes(path.join(dist.out, f)), 0);

/** Hint literals shorter than this can occur in any code. */
const MIN_HINT_LENGTH = 8;

/** Whether `node` is an identifier node called `name`. */
function isIdentifier(node: unknown, name: string): boolean {
  return (
    typeof node === "object" &&
    node !== null &&
    "type" in node &&
    node.type === "Identifier" &&
    "name" in node &&
    node.name === name
  );
}

/** The text of a string literal or of a template literal without `${`, otherwise `undefined`. */
function plainText(node: unknown): string | undefined {
  if (typeof node !== "object" || node === null || !("type" in node)) return undefined;
  if (node.type === "Literal") {
    return "value" in node && typeof node.value === "string" ? node.value : undefined;
  }
  if (node.type !== "TemplateLiteral") return undefined;
  if (!("expressions" in node) || !Array.isArray(node.expressions)) return undefined;
  if (node.expressions.length > 0) return undefined;
  if (!("quasis" in node) || !Array.isArray(node.quasis)) return undefined;
  const first: unknown = node.quasis[0];
  if (typeof first !== "object" || first === null || !("value" in first)) return undefined;
  const value = first.value;
  if (typeof value !== "object" || value === null || !("cooked" in value)) return undefined;
  return typeof value.cooked === "string" ? value.cooked : undefined;
}

/** `__GWEN_DEV__ ? "<text>" : undefined` found in the syntax tree of `code`: comments never match. */
function collectHints(node: unknown, found: Set<string>): void {
  if (Array.isArray(node)) {
    for (const item of node) collectHints(item, found);
    return;
  }
  if (typeof node !== "object" || node === null) return;
  if (
    "type" in node &&
    node.type === "ConditionalExpression" &&
    "test" in node &&
    "alternate" in node &&
    "consequent" in node
  ) {
    const text = plainText(node.consequent);
    if (
      text !== undefined &&
      text.length >= MIN_HINT_LENGTH &&
      isIdentifier(node.test, "__GWEN_DEV__") &&
      isIdentifier(node.alternate, "undefined")
    ) {
      found.add(text);
    }
  }
  for (const child of Object.values(node)) collectHints(child, found);
}

/** Every dev-only hint literal of `packages/*` `src`, tests excluded. */
function devHintsOfSources(): string[] {
  const found = new Set<string>();
  for (const pkg of fs.readdirSync(path.join(repoRoot, "packages"))) {
    const src = path.join(repoRoot, "packages", pkg, "src");
    if (!fs.existsSync(src)) continue;
    for (const entry of fs.readdirSync(src, { recursive: true })) {
      const file = String(entry).split(path.sep).join("/");
      if (!file.endsWith(".ts") || file.endsWith(".test.ts") || file.includes("__tests__/")) {
        continue;
      }
      const code = fs.readFileSync(path.join(src, file), "utf8");
      collectHints(parseSync(file, code).program, found);
    }
  }
  return [...found].sort();
}

/** The text as the minifier may write it: with its quotes and backslashes escaped. */
const spellings = (hint: string): string[] => [hint, JSON.stringify(hint).slice(1, -1)];

/** The light fixture built in development mode: the `__GWEN_DEV__` branches stay. */
async function developmentTextOfLight(): Promise<string> {
  const result = await build({
    root: fixtureRoot("light"),
    configFile: false,
    plugins: gwen(),
    logLevel: "silent",
    mode: "development",
    build: { write: false, minify: false },
  });
  const parts: string[] = [];
  for (const group of Array.isArray(result) ? result : [result]) {
    if (!("output" in group)) continue;
    for (const item of group.output) if (item.type === "chunk") parts.push(item.code);
  }
  return parts.join("\n");
}

describe("bundle-size", () => {
  it("no dev-only hint literal of the sources is in any prod dist, a dev build holds one", async () => {
    const hints = devHintsOfSources();
    // The scan itself: a broken scan would find nothing and prove nothing.
    expect(hints.length).toBeGreaterThan(20);
    for (const v of variants) {
      const dist = await distOf(v);
      const present = hints.filter((hint) =>
        spellings(hint).some((text) => dist.text.includes(text)),
      );
      expect([v, present]).toEqual([v, []]);
      // No code of the dropped-events warning.
      expectMarkers(dist.text, ["COLLISION_EVENTS_DROPPED"], false);
    }
    const dev = await developmentTextOfLight();
    expect(hints.filter((hint) => dev.includes(hint)).length).toBeGreaterThan(0);
  });

  it.each(variants)(
    "%s dist holds exactly one core binary, hashed, matching the declared variant by sha256",
    async (v) => {
      const dist = await distOf(v);
      const bvhSha = sha(bvhWasm);
      const core = dist.wasm.filter((f) => sha(path.join(dist.out, f)) !== bvhSha);
      expect(core).toHaveLength(1);
      const [file] = core;
      expect(file).toMatch(/^assets\/gwen_core_bg-[\w-]+\.wasm$/);
      expect(sha(path.join(dist.out, file ?? ""))).toBe(sha(coreWasm(v)));
      const bvh = dist.wasm.filter((f) => sha(path.join(dist.out, f)) === bvhSha);
      // No fixture has a mesh collider, the only reason to ship the BVH wasm.
      expect(bvh).toEqual([]);
    },
  );

  it.each(variants)(
    "%s dist has no dist/wasm directory, no data:application/wasm and no virtual:gwen/wasm",
    async (v) => {
      const dist = await distOf(v);
      expect(fs.existsSync(path.join(dist.out, "wasm"))).toBe(false);
      expectMarkers(dist.text, ["data:application/wasm", "virtual:gwen/wasm"], false);
    },
  );

  it.each(variants)("%s dist has no node: specifier", async (v) => {
    const dist = await distOf(v);
    expectMarkers(dist.text, ["node:"], false);
  });

  it.each(variants)("no -dev binary is in the %s prod dist", async (v) => {
    const dist = await distOf(v);
    expectMarkers(dist.text, ["-dev/"], false);
    const checked = variants.map((name) =>
      sha(path.join(repoRoot, "packages/core/wasm", `${name}-dev`, "gwen_core_bg.wasm")),
    );
    for (const file of dist.wasm) {
      expect(checked).not.toContain(sha(path.join(dist.out, file)));
    }
  });

  it("light dist has no physics marker", async () => {
    const dist = await distOf("light");
    expectMarkers(
      dist.text,
      [
        "physics_init",
        "physics3d_init",
        "physics2d_",
        "physics3d_",
        "PHYSICS2D:",
        "PHYSICS3D:",
        "wasmBridge.physics2d",
        "wasmBridge.physics3d",
      ],
      false,
    );
  });

  it("physics2d dist has no 3D marker and no BVH asset", async () => {
    const dist = await distOf("physics2d");
    // Positive control: a renamed 2D marker would silently weaken the absence checks.
    expectMarkers(dist.text, ["PHYSICS2D:", "physics_init", "physics2d_"], true);
    expectMarkers(
      dist.text,
      ["physics3d_init", "physics3d_", "PHYSICS3D:", "wasmBridge.physics3d"],
      false,
    );
    const bvhSha = sha(bvhWasm);
    expect(dist.wasm.filter((f) => sha(path.join(dist.out, f)) === bvhSha)).toEqual([]);
    expect(dist.files.filter((f) => baseName(f).startsWith("bvh"))).toEqual([]);
  });

  it("physics2d dist has no 3D transform op", async () => {
    const dist = await distOf("physics2d");
    // Positive control: a renamed 2D transform op would silently weaken the absence check.
    expectMarkers(dist.text, ["addEntityTransform", "getEntityWorldX"], true);
    expectMarkers(dist.text, OPS_3D, false);
  });

  it("a pooled prefab init ships 3D ops on light only", async () => {
    // The `distOf` fixtures have no `init`: `pose-3d` pools a prefab with one.
    const textOf = async (v: "light" | "physics2d"): Promise<string> => {
      const out = path.join(tmp, `pose-3d-${v}`);
      await build({
        root: path.join(repoRoot, "packages/vite/tests/fixtures/pose-3d", v),
        configFile: false,
        plugins: gwen(),
        logLevel: "silent",
        mode: "production",
        build: { outDir: out, emptyOutDir: true, minify: true },
      });
      const js = walk(out).filter((f) => f.endsWith(".js"));
      return js.map((f) => fs.readFileSync(path.join(out, f), "utf8")).join("\n");
    };
    const light = await textOf("light");
    const flat = await textOf("physics2d");
    // Positive controls: the pooled actor is in both builds, and its 2D writer in the physics2d one.
    expectMarkers(light, ["pose-3d-bullet", "transform3dAdd"], true);
    expectMarkers(flat, ["pose-3d-bullet", "addEntityTransform"], true);
    expectMarkers(flat, OPS_3D, false);
  });

  it("3D place ships the writer", async () => {
    const textOf = async (game: "flat" | "deep"): Promise<string> => {
      const out = path.join(tmp, `place-3d-${game}`);
      await build({
        root: path.join(repoRoot, "packages/vite/tests/fixtures/place-3d", game),
        configFile: false,
        plugins: gwen(),
        logLevel: "silent",
        mode: "production",
        build: { outDir: out, emptyOutDir: true, minify: true },
      });
      const js = walk(out).filter((f) => f.endsWith(".js"));
      return js.map((f) => fs.readFileSync(path.join(out, f), "utf8")).join("\n");
    };
    const flat = await textOf("flat");
    const deep = await textOf("deep");
    // Positive controls: the actor is in both builds, and its 2D writer in the two-number one.
    expectMarkers(flat, ["place-3d-rock", "addEntityTransform"], true);
    expectMarkers(flat, ["transform3dAdd"], false);
    expectMarkers(deep, ["place-3d-rock", "transform3dAdd"], true);
  });

  it("physics3d dist has no 2D marker", async () => {
    const dist = await distOf("physics3d");
    // Positive control, as for the 2D test.
    expectMarkers(dist.text, ["PHYSICS3D:", "physics3d_init", "physics3d_"], true);
    expectMarkers(
      dist.text,
      ["physics_init", "physics2d_", "PHYSICS2D:", "wasmBridge.physics2d"],
      false,
    );
  });

  it.each(variants)("%s dist references exactly one core binary", async (v) => {
    const dist = await distOf(v);
    // The BVH binary is referenced by its worker chunk only, never by the entry chunks.
    const chunks = dist.js.filter((f) => !baseName(f).startsWith("bvh-worker"));
    const referenced = new Set<string>();
    for (const f of chunks) {
      const code = fs.readFileSync(path.join(dist.out, f), "utf8");
      for (const match of code.matchAll(/gwen_core_bg-[\w-]+\.wasm/g)) referenced.add(match[0]);
    }
    const coreSha = sha(coreWasm(v));
    const shipped = dist.wasm.filter((f) => sha(path.join(dist.out, f)) === coreSha).map(baseName);
    expect([...referenced].sort()).toEqual(shipped.sort());
    expect(shipped).toHaveLength(1);
  });

  it.each(variants)("%s JS and wasm gzip bytes stay within bundle-budget.json", async (v) => {
    const dist = await distOf(v);
    const budgets: Record<Variant, Budget> = JSON.parse(
      fs.readFileSync(
        path.join(repoRoot, "packages/vite/tests/fixtures/bundle-budget.json"),
        "utf8",
      ),
    );
    const allowedBudget = await loadAllowedBudget();
    const stableGzipBytes = await loadStableGzip();
    const jsCode = dist.js.map((f) => fs.readFileSync(path.join(dist.out, f), "utf8"));
    const jsGzipOf = (texts: string[]): number =>
      texts.reduce((sum, text) => sum + stableGzipBytes(text), 0);
    const jsGzip = jsGzipOf(jsCode);
    // The same code built with another wasm (other build id and asset hashes) has the same size.
    const otherWasm = jsCode.map(withOtherWasmHashes);
    expect(otherWasm, "the build carries a build id and asset hashes to replace").not.toEqual(
      jsCode,
    );
    expect(jsGzipOf(otherWasm)).toBe(jsGzip);
    // Vitest prints `expected <measured> to be less than or equal to <allowed>`.
    expect(jsGzip).toBeLessThanOrEqual(allowedBudget(budgets[v].jsGzipBytes));
    expect(gzipSum(dist, dist.wasm)).toBeLessThanOrEqual(allowedBudget(budgets[v].wasmGzipBytes));
  });

  it("app-light contains no framework-provider string", async () => {
    // The row of the provider table: its export name is the one string that no other code carries.
    const markers = ["CameraCorePlugin"];
    // Positive control: the built @gwenjs/app carries the table (in `resolve.js` or in a shared
    // chunk). A renamed row would otherwise leave the absence check below with nothing to find.
    const appDist = path.join(repoRoot, "packages/app/dist");
    const appText = fs
      .readdirSync(appDist)
      .filter((f) => f.endsWith(".js"))
      .map((f) => fs.readFileSync(path.join(appDist, f), "utf8"))
      .join("\n");
    expectMarkers(appText, markers, true);
    const dist = await distOf("light");
    expectMarkers(dist.text, markers, false);
  });

  it("app-light has no ZONE_ and a zone-import build holds ZONE_", async () => {
    const light = await distOf("light");
    expectMarkers(light.text, ["ZONE_", "zone:status"], false);
    // The control: a build that imports `@gwenjs/core/zone` carries the zone error codes.
    const out = path.join(tmp, "zone-app");
    const failure = await build({
      root: path.join(repoRoot, "packages/vite/tests/fixtures/zone-app"),
      configFile: false,
      plugins: gwen(),
      logLevel: "silent",
      mode: "production",
      build: { outDir: out, emptyOutDir: true, minify: true },
    }).then(
      () => undefined,
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
    expect(failure).toBeUndefined();
    const zoneText = walk(out)
      .filter((file) => file.endsWith(".js"))
      .map((file) => fs.readFileSync(path.join(out, file), "utf8"))
      .join("\n");
    expectMarkers(zoneText, ["ZONE_"], true);
  }, 120_000);

  it("only a store build carries store code", async () => {
    // `useStore` is the composable its context errors name: a minifier keeps the string.
    const markers = ["useStore"];
    const light = await distOf("light");
    expectMarkers(light.text, markers, false);
    // The control: a build that imports `@gwenjs/core/store` carries it.
    const out = path.join(tmp, "store-app");
    const failure = await build({
      root: path.join(repoRoot, "packages/vite/tests/fixtures/store-app"),
      configFile: false,
      plugins: gwen(),
      logLevel: "silent",
      mode: "production",
      build: { outDir: out, emptyOutDir: true, minify: true },
    }).then(
      () => undefined,
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
    expect(failure).toBeUndefined();
    const storeText = walk(out)
      .filter((file) => file.endsWith(".js"))
      .map((file) => fs.readFileSync(path.join(out, file), "utf8"))
      .join("\n");
    expectMarkers(storeText, markers, true);
  }, 120_000);

  it("lookup unused", async () => {
    // The same actor game, built with and without its `useActorLookup` call.
    const textOf = async (plugins: Plugin[]): Promise<string> => {
      const out = path.join(tmp, `actor-lookup-app-${plugins.length}`);
      const built = build({
        root: path.join(repoRoot, "packages/vite/tests/fixtures/actor-lookup-app"),
        configFile: false,
        plugins: [...plugins, ...gwen()],
        logLevel: "silent",
        mode: "production",
        build: { outDir: out, emptyOutDir: true, minify: true },
      });
      await expect(built).resolves.toBeDefined();
      const chunks = walk(out).filter((file) => file.endsWith(".js"));
      return chunks.map((file) => fs.readFileSync(path.join(out, file), "utf8")).join("\n");
    };
    const noCall: Plugin = {
      name: "test:no-lookup",
      enforce: "pre",
      transform(code, id) {
        if (!id.endsWith("actor-lookup-app/src/scenes/main.ts")) return undefined;
        return code.replace(", useActorLookup }", " }").replace("useActorLookup(Enemy)", "Enemy");
      },
    };
    // `useActorLookup` is the composable its context error names: a minifier keeps the string.
    expectMarkers(await textOf([noCall]), ["useActorLookup"], false);
    expectMarkers(await textOf([]), ["useActorLookup"], true);
  }, 120_000);

  it("useSelf code", async () => {
    // The same actor app, built with and without its `useSelf` call.
    const textOf = async (plugins: Plugin[]): Promise<string> => {
      const out = path.join(tmp, `use-self-app-${plugins.length}`);
      const built = build({
        root: path.join(repoRoot, "packages/vite/tests/fixtures/use-self-app"),
        configFile: false,
        plugins: [...plugins, ...gwen()],
        logLevel: "silent",
        mode: "production",
        build: { outDir: out, emptyOutDir: true, minify: true },
      });
      await expect(built).resolves.toBeDefined();
      const chunks = walk(out).filter((file) => file.endsWith(".js"));
      return chunks.map((file) => fs.readFileSync(path.join(out, file), "utf8")).join("\n");
    };
    const noCall: Plugin = {
      name: "test:no-use-self",
      enforce: "pre",
      transform(code, id) {
        if (!id.endsWith("use-self-app/src/scenes/main.ts")) return undefined;
        return code.replace(", useSelf }", " }").replace("useSelf().release();", "");
      },
    };
    // `useSelf` is the composable its context error names: a minifier keeps the string.
    expectMarkers(await textOf([noCall]), ["useSelf"], false);
    expectMarkers(await textOf([]), ["useSelf"], true);
  }, 120_000);

  it("trait code", async () => {
    // The same actor app, built with and without its trait. `src/traits.ts` also exports one that
    // nobody imports.
    const textOf = async (plugins: Plugin[]): Promise<string> => {
      const out = path.join(tmp, `trait-app-${plugins.length}`);
      const built = build({
        root: path.join(repoRoot, "packages/vite/tests/fixtures/trait-app"),
        configFile: false,
        plugins: [...plugins, ...gwen()],
        logLevel: "silent",
        mode: "production",
        build: { outDir: out, emptyOutDir: true, minify: true },
      });
      await expect(built).resolves.toBeDefined();
      const chunks = walk(out).filter((file) => file.endsWith(".js"));
      return chunks.map((file) => fs.readFileSync(path.join(out, file), "utf8")).join("\n");
    };
    const noCall: Plugin = {
      name: "test:no-trait",
      enforce: "pre",
      transform(code, id) {
        if (!id.endsWith("trait-app/src/scenes/main.ts")) return undefined;
        return code
          .replace(", useTrait, useTraitOf }", " }")
          .replace('import { Damageable } from "../traits";', "")
          .replace("useTrait(Damageable, { hit: () => {} });", "")
          .replace("const damageable = useTraitOf(Damageable);", "")
          .replace("damageable(enemy.spawn())?.hit()", "enemy.spawn()");
      },
    };
    // `useTrait` is the composable its context error names, and the start of `useTraitOf`.
    const markers = ["useTrait", "fixture-damageable", "gwen.trait.given"];
    expectMarkers(await textOf([noCall]), markers, false);
    const used = await textOf([]);
    expectMarkers(used, markers, true);
    expectMarkers(used, ["fixture-nobody-uses-me"], false);
  }, 120_000);

  it("trait published types", () => {
    // A kit that exports a trait emits its `.d.ts` against the built core. A game then reads `T`
    // from that file, and what the trait stores is not on it.
    const kit = path.join(repoRoot, "packages/vite/tests/fixtures/trait-app/kit");
    const emitted = path.join(kit, "emitted.d.ts");
    const game = path.join(kit, "game.ts");
    const probe = [
      'import { expectTypeOf } from "vitest";',
      'import { useTraitOf } from "@gwenjs/core/actor";',
      'import { Damageable } from "./emitted.js";',
      "declare const id: Parameters<ReturnType<typeof useTraitOf>>[0];",
      "expectTypeOf(useTraitOf(Damageable)(id)).toEqualTypeOf<{ hit: (amount: number) => void } | undefined>();",
      "Damageable.given;",
    ];
    const options: ts.CompilerOptions = {
      strict: true,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      lib: ["lib.esnext.d.ts", "lib.dom.d.ts"],
      types: [],
      declaration: true,
      emitDeclarationOnly: true,
    };
    const virtual = new Map([[game, probe.join("\n")]]);
    const host = ts.createCompilerHost(options, true);
    const { fileExists, readFile } = host;
    host.fileExists = (file) => virtual.has(file) || fileExists(file);
    host.readFile = (file) => virtual.get(file) ?? readFile(file);
    host.writeFile = (_file, text) => void virtual.set(emitted, text);

    const source = ts.createProgram([path.join(kit, "index.ts")], options, host);
    const emit = [...ts.getPreEmitDiagnostics(source), ...source.emit().diagnostics];
    // `vitest` brings types of its own that need Node: only the game file is judged.
    const program = ts.createProgram([game], { ...options, skipLibCheck: true }, host);
    const refused = ts.getPreEmitDiagnostics(program).map((d) => {
      const line = d.file?.getLineAndCharacterOfPosition(d.start ?? 0).line;
      return `${path.basename(d.file?.fileName ?? "")}:${(line ?? -1) + 1}`;
    });

    expect({ emit: emit.map((d) => d.code), written: virtual.has(emitted), refused }).toEqual({
      emit: [],
      written: true,
      refused: ["game.ts:6"],
    });
  });

  it("useStates code", async () => {
    // The same actor app, built with and without its `useStates` call.
    const textOf = async (plugins: Plugin[]): Promise<string> => {
      const out = path.join(tmp, `use-states-app-${plugins.length}`);
      const built = build({
        root: path.join(repoRoot, "packages/vite/tests/fixtures/use-states-app"),
        configFile: false,
        plugins: [...plugins, ...gwen()],
        logLevel: "silent",
        mode: "production",
        build: { outDir: out, emptyOutDir: true, minify: true },
      });
      await expect(built).resolves.toBeDefined();
      const chunks = walk(out).filter((file) => file.endsWith(".js"));
      return chunks.map((file) => fs.readFileSync(path.join(out, file), "utf8")).join("\n");
    };
    const noCall: Plugin = {
      name: "test:no-use-states",
      enforce: "pre",
      transform(code, id) {
        if (!id.endsWith("use-states-app/src/scenes/main.ts")) return undefined;
        return code.replace(", useStates }", " }").replace('useStates("idle", { idle: {} });', "");
      },
    };
    // `useStates` is the composable its context error names: a minifier keeps the string.
    expectMarkers(await textOf([noCall]), ["useStates"], false);
    expectMarkers(await textOf([]), ["useStates"], true);
  }, 120_000);

  it("save code", async () => {
    // `saveStorage` is the service `useSave` injects: a minifier keeps the string.
    const markers = ["saveStorage"];
    const textOf = async (fixture: "store-app" | "save-app"): Promise<string> => {
      const out = path.join(tmp, `save-code-${fixture}`);
      const failure = await build({
        root: path.join(repoRoot, "packages/vite/tests/fixtures", fixture),
        configFile: false,
        plugins: gwen(),
        logLevel: "silent",
        mode: "production",
        build: { outDir: out, emptyOutDir: true, minify: true },
      }).then(
        () => undefined,
        (error: unknown) => (error instanceof Error ? error.message : String(error)),
      );
      expect(failure).toBeUndefined();
      return walk(out)
        .filter((file) => file.endsWith(".js"))
        .map((file) => fs.readFileSync(path.join(out, file), "utf8"))
        .join("\n");
    };
    expectMarkers(await textOf("store-app"), markers, false);
    // The control: a build that calls `useSave` carries it.
    expectMarkers(await textOf("save-app"), markers, true);
  }, 120_000);

  it("only a game that calls useSave holds IndexedDB code", async () => {
    // The database name of `indexedDbStorage`, and the platform global it opens it with.
    const markers = ["gwen:save", "indexedDB"];
    const textOf = async (
      fixture: "store-app" | "save-app" | "save-game-app",
      plugins: Plugin[] = [],
    ): Promise<string> => {
      const out = path.join(tmp, `indexed-db-${fixture}-${plugins.length}`);
      await build({
        root: path.join(repoRoot, "packages/vite/tests/fixtures", fixture),
        configFile: false,
        plugins: [...plugins, ...gwen()],
        logLevel: "silent",
        mode: "production",
        build: { outDir: out, emptyOutDir: true, minify: true },
      });
      return walk(out)
        .filter((file) => file.endsWith(".js"))
        .map((file) => fs.readFileSync(path.join(out, file), "utf8"))
        .join("\n");
    };
    // `useSave` imported from `@gwenjs/core/store`, then auto-imported.
    expectMarkers(await textOf("save-app"), markers, true);
    expectMarkers(await textOf("save-game-app"), markers, true);
    // Imported from `#gwen/store`, the id of a plugin: the scene is rewritten before the scan.
    let rewritten = 0;
    const fromEngineId: Plugin = {
      name: "test:use-save-from-gwen",
      enforce: "pre",
      transform(code, id) {
        if (!id.endsWith("save-game-app/src/scenes/main.ts")) return undefined;
        rewritten += 1;
        return `import { useSave } from "#gwen/store";\n${code}`;
      },
    };
    expectMarkers(await textOf("save-game-app", [fromEngineId]), markers, true);
    expect(rewritten).toBeGreaterThan(0);
    // The control: a store game with no `useSave`.
    expectMarkers(await textOf("store-app"), markers, false);
  }, 240_000);

  it("physics3d dist holds the BVH worker binary only for a game with a mesh", async () => {
    const isWorker = (f: string): boolean => /^assets\/bvh-worker-[^/]+\.js$/.test(f);
    expect((await distOf("physics3d")).files.filter(isWorker)).toEqual([]);

    const fixtures = path.join(repoRoot, "packages/integration/tests/fixtures");
    const out = path.join(tmp, "physics3d-mesh");
    const addMesh: Plugin = {
      name: "test:add-mesh",
      enforce: "pre",
      transform(_code, id) {
        if (!id.endsWith("app-physics3d/src/ground.ts")) return undefined;
        return fs.readFileSync(path.join(fixtures, "mesh-ground.ts"), "utf8");
      },
    };
    await build({
      root: fixtureRoot("physics3d"),
      configFile: false,
      plugins: [addMesh, ...gwen({ root: fixtureRoot("physics3d") })],
      logLevel: "silent",
      mode: "production",
      build: { outDir: out, emptyOutDir: true, minify: true },
    });
    const files = walk(out);
    const bvhSha = sha(bvhWasm);
    const bvh = files.filter((f) => f.endsWith(".wasm") && sha(path.join(out, f)) === bvhSha);
    expect(bvh).toHaveLength(1);
    expect(files.filter(isWorker)).toHaveLength(1);
  });

  it("app-physics2d-uses-3d fails the build with VITE:VARIANT_REQUIRED naming physics3d", async () => {
    const root = path.join(repoRoot, "packages/integration/tests/fixtures/app-physics2d-uses-3d");
    const failure = await build({
      root,
      configFile: false,
      plugins: gwen({ root }),
      logLevel: "silent",
      mode: "production",
      build: { outDir: path.join(tmp, "uses-3d"), emptyOutDir: true },
    }).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(Error);
    const message = failure instanceof Error ? failure.message : "";
    for (const token of [
      "VITE:VARIANT_REQUIRED",
      "src/probe.ts",
      "@gwenjs/physics3d",
      '"physics3d" variant',
    ]) {
      expect([token, message.includes(token)]).toEqual([token, true]);
    }
  });

  it("app-ssr builds with @gwenjs/core external and the server runs", async () => {
    const run = await ssrRunOf("app-ssr");
    expect([run.status, run.stdout]).toEqual([0, "frames:1\n"]);
    expect(run.warnings.filter((warning) => warning.includes("ssr.noExternal"))).toEqual([]);
  });

  it("app-ssr-noexternal warns at config time", async () => {
    const run = await ssrRunOf("app-ssr-noexternal");
    expect(run.warnings.filter((warning) => warning.includes("ssr.noExternal"))).toHaveLength(1);
  });

  it("app-ssr-noexternal bundled server fails with CORE:WASM_LOAD_ERROR", async () => {
    const run = await ssrRunOf("app-ssr-noexternal");
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("CORE:WASM_LOAD_ERROR");
  });
});

describe("what a game does not import", () => {
  /** The folder of the temp packages and games, with the `@gwenjs` packages in its `node_modules`. */
  let linked: string | undefined;
  function gameBase(): string {
    if (linked !== undefined) return linked;
    const base = path.join(fs.realpathSync(tmp), "unused-definitions");
    const scope = path.join(base, "node_modules", "@gwenjs");
    fs.mkdirSync(scope, { recursive: true });
    for (const name of ["app", "core", "kit", "physics-core", "vite"]) {
      fs.symlinkSync(path.join(repoRoot, "packages", name), path.join(scope, name), "dir");
    }
    linked = base;
    return base;
  }

  /**
   * The words of `words` that the production build of a game holds, when the game imports `used`
   * from the compiled package `pkg` made of `files`.
   */
  async function wordsKept(
    pkg: string,
    files: Readonly<Record<string, string>>,
    used: string,
    words: readonly string[],
  ): Promise<string[]> {
    const base = gameBase();
    const write = (file: string, text: string): void => {
      fs.mkdirSync(path.dirname(path.join(base, file)), { recursive: true });
      fs.writeFileSync(path.join(base, file), text);
    };
    write(
      `node_modules/${pkg}/package.json`,
      `{ "name": "${pkg}", "type": "module", "exports": "./index.js", "sideEffects": false }`,
    );
    for (const [file, text] of Object.entries(files)) write(`node_modules/${pkg}/${file}`, text);
    write(`${pkg}-game/package.json`, `{ "name": "game", "type": "module" }`);
    write(
      `${pkg}-game/gwen.config.ts`,
      `import { defineConfig } from "@gwenjs/app";\nexport default defineConfig({ mainScene: "main" });\n`,
    );
    write(
      `${pkg}-game/index.html`,
      `<!doctype html><html><body><script type="module" src="/@gwenjs/gwen-entry"></script></body></html>`,
    );
    write(
      `${pkg}-game/src/scenes/main.ts`,
      `import { defineScene } from "@gwenjs/core/scene";\nimport { ${used} } from "${pkg}";\nexport const Main = defineScene("main", () => {\n  console.log(${used});\n});\n`,
    );
    const result = await build({
      root: path.join(base, `${pkg}-game`),
      configFile: false,
      plugins: gwen(),
      logLevel: "silent",
      mode: "production",
      build: { write: false, minify: true },
    });
    const code = (Array.isArray(result) ? result : [result])
      .flatMap((group) => ("output" in group ? group.output : []))
      .map((item) => (item.type === "chunk" ? item.code : ""))
      .join("\n");
    return words.filter((word) => code.includes(word));
  }

  /**
   * A package of 40 definitions, each with its own word, and a game that uses the first one: in
   * one file per definition, then all in one file.
   */
  async function expectOnlyTheUsed(
    kind: string,
    imports: string,
    define: (word: string, index: number) => string,
  ): Promise<void> {
    const words = Array.from(
      { length: 40 },
      (_, i) => `${kind}-word-${String(i).padStart(2, "0")}`,
    );
    const reexports = words.map((_, i) => `export { d as d${i} } from "./d${i}.js";`).join("\n");
    const perFile = Object.fromEntries([
      ["index.js", reexports],
      ...words.map((word, i) => [`d${i}.js`, `${imports}\nexport const d = ${define(word, i)};\n`]),
    ]);
    const exports = words.map((word, i) => `export const d${i} = ${define(word, i)};`);
    const oneFile = { "index.js": [imports, ...exports].join("\n") };
    const used = words.slice(0, 1);
    expect(await wordsKept(`${kind}-per-file`, perFile, "d0", words)).toEqual(used);
    expect(await wordsKept(`${kind}-one-file`, oneFile, "d0", words)).toEqual(used);
  }

  const ACTOR_IMPORTS = `import { defineActor, definePrefab } from "@gwenjs/core/actor";`;
  const actor = (word: string): string =>
    `defineActor(definePrefab([]), () => { console.log("${word}"); })`;

  it("unused actors", async () => {
    // Every second one has no prefab. The used one has one.
    await expectOnlyTheUsed("actor", ACTOR_IMPORTS, (word, i) =>
      i % 2 === 0 ? actor(word) : `defineActor(() => { console.log("${word}"); })`,
    );
  });

  it("unused systems", async () => {
    await expectOnlyTheUsed(
      "system",
      `import { defineSystem } from "@gwenjs/core/system";`,
      (word) => `defineSystem("${word}", () => {})`,
    );
  });

  it("unused components", async () => {
    await expectOnlyTheUsed(
      "component",
      `import { defineComponent, Types } from "@gwenjs/core";`,
      (word) => `defineComponent({ name: "${word}", schema: { x: Types.f32 } })`,
    );
  });

  it("unused prefabs", async () => {
    await expectOnlyTheUsed(
      "prefab",
      `import { definePrefab } from "@gwenjs/core/actor";`,
      (word) => `definePrefab([], { name: "${word}" })`,
    );
  });

  it("unused scenes", async () => {
    await expectOnlyTheUsed(
      "scene",
      `import { defineScene } from "@gwenjs/core/scene";`,
      (word) => `defineScene("${word}", () => {})`,
    );
  });

  it("unused stores", async () => {
    await expectOnlyTheUsed(
      "store",
      `import { defineStore } from "@gwenjs/core/store";`,
      (word) => `defineStore("${word}", () => ({ n: 0 }))`,
    );
  });

  it("unused hooks", async () => {
    await expectOnlyTheUsed(
      "hook",
      `import { defineHooks } from "@gwenjs/core";`,
      (word) => `defineHooks({ "${word}:hit": () => {} })`,
    );
  });

  it("unused zones", async () => {
    await expectOnlyTheUsed(
      "zone",
      `import { defineZone } from "@gwenjs/core/zone";`,
      (word) => `defineZone("${word}", { area: { x: 0, y: 0, width: 1, height: 1 }, setup() {} })`,
    );
  });

  it("unused pools", async () => {
    await expectOnlyTheUsed(
      "pool",
      `${ACTOR_IMPORTS}\nimport { defineActorPool } from "@gwenjs/core/actor";`,
      (word) => `defineActorPool(${actor(word)}, { size: 1 })`,
    );
  });

  it("unused wasm surfaces", async () => {
    await expectOnlyTheUsed(
      "surface",
      `import { defineWasmSurface } from "@gwenjs/core/bridge";`,
      (word) => `defineWasmSurface({ id: "${word}", exports: [], codePrefix: "X:" })`,
    );
  });

  it("unused plugins", async () => {
    // Every second one has a declaration before its factory.
    await expectOnlyTheUsed(
      "plugin",
      `import { definePlugin } from "@gwenjs/kit/plugin";`,
      (word, i) => {
        const factory = `() => ({ name: "${word}", setup() {} })`;
        return i % 2 === 0
          ? `definePlugin(${factory})`
          : `definePlugin({ provides: [] }, ${factory})`;
      },
    );
  });

  it("unused modules", async () => {
    await expectOnlyTheUsed(
      "module",
      `import { defineGwenModule } from "@gwenjs/kit/module";`,
      (word) => `defineGwenModule({ meta: { name: "${word}" }, setup() {} })`,
    );
  });

  it("unused physics modules", async () => {
    await expectOnlyTheUsed(
      "physics",
      `import { definePhysicsModule } from "@gwenjs/physics-core/module";`,
      (word) =>
        `definePhysicsModule({ name: "${word}", defaults: {}, plugin: { from: "x" }, vitePlugin: () => ({ name: "x" }), autoImports: [] })`,
    );
  });

  it("unused actors that need a shared actor", async () => {
    const named = (word: string, factory = ""): string =>
      `defineActor(definePrefab([]), () => { console.log("${word}"); ${factory}}`;
    const words = Array.from({ length: 40 }, (_, i) => `need-word-${String(i).padStart(2, "0")}`);
    const source = [
      `import { defineActor, definePrefab, useActor } from "@gwenjs/core/actor";`,
      `export const Shared = ${named("need-shared")});`,
      `export const Given = ${named("need-given")});`,
      `export const Other = ${named("need-other")});`,
      // The used actor and every third other one name a dependency by hand.
      ...words.map((word, i) => {
        const given = i === 0 ? "Given" : "Other";
        const options = i % 3 === 0 ? `, { deps: [${given}] }` : "";
        return `export const d${i} = ${named(word, "useActor(Shared); ")}${options});`;
      }),
      "",
    ].join("\n");
    const out = await runPipeline(source, { id: "/pkg/index.ts", units: BUILT_IN_UNITS });
    const all = [...words, "need-shared", "need-given", "need-other"];

    const kept = await wordsKept("needs", { "index.js": out?.code ?? source }, "d0", all);

    expect(kept).toEqual(["need-word-00", "need-shared", "need-given"]);
  });

  it("boss leaves", async () => {
    const index = [
      ACTOR_IMPORTS,
      `export const Enemy = ${actor("boss-leaves-enemy")};`,
      `export const Boss = ${actor("boss-leaves-boss")};`,
    ].join("\n");
    const words = ["boss-leaves-enemy", "boss-leaves-boss"];
    const kept = await wordsKept("boss-leaves", { "index.js": index }, "Enemy", words);
    expect(kept).toEqual(["boss-leaves-enemy"]);
  });
});

const schemaDist = path.join(repoRoot, "packages/schema/dist");
const errorFixtures = path.join(repoRoot, "packages/vite/tests/fixtures/error-codes");
/** `"PREFIX:NAME"` as a string literal, with either quote. */
const CODE_LITERAL = /["'][A-Z][A-Z0-9]*:[A-Z][A-Z0-9_]+["']/;

interface CoreCode {
  name: string;
  engine?: boolean;
}

function coreTableCodes(): CoreCode[] {
  const table: { codes: CoreCode[] } = JSON.parse(
    fs.readFileSync(path.join(repoRoot, "packages/core/errors.table.json"), "utf8"),
  );
  return table.codes;
}

/** The text of every hand-written `.ts` file of the schema sources, joined. */
function schemaHandWritten(): string {
  const dir = path.join(repoRoot, "packages/schema/src");
  return fs
    .readdirSync(dir)
    .filter((file) => file.endsWith(".ts") && file !== "core-codes.generated.ts")
    .map((file) => fs.readFileSync(path.join(dir, file), "utf8"))
    .join("\n");
}

/**
 * The table codes whose `CORE:NAME` literal is written nowhere else in the schema sources.
 * Another schema module may hold the same literal (`CORE:INTROSPECTION_PAGE_INVALID`): that one
 * stays in a bundle for its own reason, so it proves nothing about `CoreErrorCodes`.
 */
function ownedCodes(): string[] {
  const written = schemaHandWritten();
  return coreTableCodes()
    .map((entry) => `CORE:${entry.name}`)
    .filter((code) => !written.includes(code));
}

/** An ES build of one error-codes fixture against the built `dist` of `@gwenjs/schema`. */
async function bundleOf(fixture: string): Promise<string> {
  const result = await build({
    root: errorFixtures,
    configFile: false,
    logLevel: "silent",
    mode: "production",
    resolve: {
      alias: {
        "@gwenjs/schema": path.join(schemaDist, "index.js"),
        "core-wasm-errors": path.join(repoRoot, "packages/core/src/core/error-classes/wasm.ts"),
      },
    },
    define: { __GWEN_DEV__: "false" },
    build: {
      write: false,
      minify: true,
      lib: { entry: path.join(errorFixtures, fixture), formats: ["es"], fileName: "out" },
    },
  });
  return (Array.isArray(result) ? result : [result])
    .flatMap((group) => ("output" in group ? group.output : []))
    .flatMap((item) => (item.type === "chunk" ? [item.code] : []))
    .join("\n");
}

it("bundle-error-codes a game reading one schema code bundles that code only", async () => {
  const owned = ownedCodes();
  // The scan itself: a broken scan would find nothing and prove nothing.
  expect(owned.length).toBeGreaterThan(20);
  const one = await bundleOf("schema-one.ts");
  expect(one).toContain("CORE:HOOK_NAME_INVALID");
  expect(owned.filter((code) => code !== "CORE:HOOK_NAME_INVALID" && one.includes(code))).toEqual(
    [],
  );
  const none = await bundleOf("schema-none.ts");
  expect(owned.filter((code) => none.includes(code))).toEqual([]);
}, 120_000);

it("bundle-error-codes a game calling isCoreWasmErrorCode keeps the ENGINE_CODES members and drops the other codes", async () => {
  const engine = coreTableCodes().filter((entry) => entry.engine === true);
  const engineCodes = engine.map((entry) => `CORE:${entry.name}`);
  expect(engineCodes.length).toBeGreaterThan(10);
  const text = await bundleOf("core-engine.ts");
  expect(engineCodes.filter((code) => !text.includes(code))).toEqual([]);
  const others = ownedCodes().filter((code) => !engineCodes.includes(code));
  expect(others.length).toBeGreaterThan(20);
  expect(others.filter((code) => text.includes(code))).toEqual([]);
}, 120_000);

it("bundle-error-codes schema dist keeps its four entries and index.js holds no code string", () => {
  for (const entry of ["index.js", "index.cjs", "index.d.ts", "index.d.cts"]) {
    expect([entry, fs.existsSync(path.join(schemaDist, entry))]).toEqual([entry, true]);
  }
  const entryText = fs.readFileSync(path.join(schemaDist, "index.js"), "utf8");
  expect(CODE_LITERAL.exec(entryText)?.[0]).toBeUndefined();
});
