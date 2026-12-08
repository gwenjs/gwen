import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { afterEach } from "node:test";
import { fileURLToPath } from "node:url";
import { generate } from "./readme-exports.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const script = path.join(repo, "scripts/readme-exports.mjs");
const oxfmt = path.join(repo, "node_modules/.bin/oxfmt");
const scratch = process.env.TMPDIR ?? tmpdir();
const END = "<!-- readme-exports:end -->";
const needsOxfmt = {
  skip:
    process.env.GITHUB_JOB === "agent-hygiene"
      ? "the agent-hygiene job has no node_modules"
      : false,
};
const PACKAGES = [
  "app",
  "camera-core",
  "core",
  "kit",
  "math",
  "physics-core",
  "physics2d",
  "physics3d-fracture",
  "physics3d",
  "plugin-conformance",
  "renderer-core",
  "schema",
  "vite",
];
const KIT_HAND_LINES = [
  [
    ".",
    "`tryUseEngine` returns the engine `useEngine()` returns, or `undefined` where `useEngine()` would throw `CORE:OUTSIDE_ENGINE_CONTEXT`, and never throws.",
  ],
  [
    "./plugin",
    "`createExtensionRegistry({ name })` builds a per-engine list of extension contributions. `register` returns an idempotent disposer. `invokeEach` catches a throwing item, emits one error, disposes that item, and continues. `isExtensionApiCompatible(required, actual)` is true when `actual` is defined, the majors are equal, and `actual.minor >= required.minor`.",
  ],
  [
    "./module",
    "`defineGwenModule` and `validateGwenModule` throw `GwenModuleDefinitionError` (`KIT:MODULE_INVALID`, `fields` lists every invalid path).",
  ],
];
const CORE_HAND_LINES = [
  [".", "`EngineMemory` — Per-engine views over gwen-core linear memory.", "after"],
  [
    ".",
    "`FLAG_TELEPORT` — Bit 2 of a history slot: the renderer copies `current` and skips the lerp.",
    "after",
  ],
  [
    ".",
    "`GwenTransformRefError` — The `transform:2d` or `transform:3d` reader rejected a call; `reason` is `dead-entity`, `foreign-engine` or `engine-stopped`.",
    "after",
  ],
  [
    ".",
    "`GwenCoreAbiError` — The core binary abi is missing or is not the number this package expects.",
    "after",
  ],
  [
    ".",
    "`GwenWasmAbiError` — A plugin WASM module declared an ABI version other than the core's.",
    "after",
  ],
  [".", "`GwenWasmError` — Recoverable failure of one core WASM export.", "after"],
  [".", "`GwenWasmPanicError` — A core WASM trap that does not extend `GwenWasmError`.", "after"],
  [
    ".",
    "`GwenWasmMismatchError` — A compiled module does not match the glue from the same build.",
    "after",
  ],
  [".", "`GwenWasmMismatchReason` — `build`, `fingerprint`, `exports`, or `imports`.", "after"],
  [
    ".",
    "`createEngineLocal` — Returns an `EngineLocal<T>` from `init` and an optional `dispose`.",
    "after",
  ],
  [
    ".",
    "`isEntityDormant` — `isEntityDormant(engine, id)` is `true` once a pooled actor's `release()` is flushed at the end of the frame; a pooled actor with no component row always reads `false`.",
    "after",
  ],
  [
    ".",
    "`CoreWasmErrorCode` — Codes a core WASM export puts on the thrown `Error`; panic is not in this set.",
    "after",
  ],
  [".", "`EngineFrame` — Interpolation state for the display frame currently running.", "after"],
  [".", "`EngineLocal` — Per-engine state slot.", "after"],
  [".", "`GwenEngineStateMethod` — Lifecycle call rejected by `GwenEngineStateError`.", "after"],
  [
    ".",
    "`GwenWasmModules` — Augmentable registry of loaded WASM module names to their export types.",
    "after",
  ],
  [".", "`MemoryView` — Named view with `array`, `epoch`, and `dispose()`.", "after"],
  [".", "`MemoryViewArray` — Typed array or `DataView` for one `MemoryViewType`.", "after"],
  [
    ".",
    "`MemoryViewDescriptor` — Name, view type, and functions that return the pointer and the length.",
    "after",
  ],
  [".", '`MemoryViewType` — `WasmMemoryRegion["type"]` or `"dataview"`.', "after"],
  [
    ".",
    "`TransformRefInvalidReason` — `dead-entity`, `foreign-engine` or `engine-stopped`.",
    "after",
  ],
  [
    "./actor",
    "`PrefabEntries` — One prefab slot per component. `definePrefab` also accepts a bare component or a prefab in that list.",
    "after",
  ],
  ["./actor", "`PrefabOverrides` — Flat field bag merged into every component at spawn.", "after"],
  [
    "./bridge",
    "`defineWasmSurface` takes a plugin-declared `Exports` interface, an `id` and a `codePrefix`. `useWasmSurface` binds that `WasmSurfaceSpec` to the current engine. `WasmSurfaceHandle.exports` is the live glue, typed as `Exports`. Call `requireExports()` in setup. It throws `CORE:WASM_EXPORT_MISSING` when a declared name is absent. `memory`, `allocSharedBuffer` and `freeSharedBuffer` delegate to the engine bridge.",
    "after",
  ],
  ["./internal", "no semver guarantee — framework packages and generated code only", "before"],
  [
    "./internal",
    "`GwenCoreGlueFactoryModule` — Creates one glue instance through `createGlue`.",
    "after",
  ],
  [
    "./internal",
    "`asFullEngine` — Narrows the engine base that a plugin `setup()` receives to the full engine, without a cast at the call site.",
    "after",
  ],
  [
    "./internal",
    "`GwenCoreGlueInstance` — One wasm-bindgen glue state: its `Engine` class and `initSync`, which instantiates a compiled module.",
    "after",
  ],
  [
    "./internal",
    "`WasmInstanceMode` — `shared` keeps one instance per module, and `isolated` is one instance per acquire.",
    "after",
  ],
  [
    "./internal",
    "`WasmInstanceProvider` — Acquires a glue and its memory for a compiled module, and releases that glue.",
    "after",
  ],
  [
    "./internal",
    "`_getActorContext` — Actor context for the spawn in progress, or `null` when no factory is running.",
    "after",
  ],
  [
    "./internal",
    "`hotCompareComponent` — Dev only: compares two definitions of one component and reports `reload` when the name or a field layout differs.",
    "after",
  ],
  [
    "./internal",
    "`hotReplaceActor` — Dev only: respawns every live instance of an actor with a new factory on every engine that installed it, keeping each entity id and component values, and reports `reload` when an engine is not `idle` or `running`.",
    "after",
  ],
  [
    "./internal",
    "`hotReplaceLayout` — Dev only: disposes and loads again every loaded `useLayout` handle of a layout with its new factory, and reports `reload` when an engine is not `idle` or `running`.",
    "after",
  ],
  [
    "./internal",
    "`hotReplacePlugin` — Dev only: swaps a local plugin in place, together with the plugins that name it in `requires.plugins`. Saves `hot` state of the swapped plugin and of those plugins before any teardown, retires the system and actor readers of its services and of those plugins' services, tears them down last installed first, installs the next plugin, restores its saved state, installs each of those plugins again and restores its saved state right after that install, then builds those readers again. Reports `reload` when the engine is not `idle` or `running`. Reports `plugin-in-use` when a plugin that does not name it requires such a service, or a scene or a plugin outside that set still reads one, or the name changed. Reports `extension-api-mismatch` when a reinstall is rejected with `CORE:PLUGIN_EXTENSION_API_MISMATCH`, and `plugin-swap-failed` when a reinstall fails for another reason or the new plugin was not installed. An applied swap can set `detail` to `hot state not restored`.",
    "after",
  ],
  [
    "./internal",
    "`hotReplaceScene` — Dev only: swaps a scene in place on every engine that installed it, and reports `reload` when the scene name differs, an engine is not `idle` or `running`, or a removed plugin is still required (`plugin-in-use`).",
    "after",
  ],
  [
    "./internal",
    "`registerSceneHandles` — Records the system handles of one scene on an engine so pause and resume follow that scene.",
    "after",
  ],
  [
    "./internal",
    "`hotReplaceSystem` — Dev only: swaps the body of a system in place on every engine that installed it, and reports `reload` when an engine is not `idle` or `running`.",
    "after",
  ],
  [
    "./internal",
    "`invalidateWasmModule` — Drops the module cached for a URL and reports whether an entry was removed.",
    "after",
  ],
  [
    "./internal",
    "`poisonWasmBridge` — Marks a core bridge poisoned after a trap that did not go through `toGwenWasmError`.",
    "after",
  ],
  [
    "./internal",
    "`reportRejectedHook` — Attaches a rejection handler to a fire-and-forget `callHook` result.",
    "after",
  ],
  [
    "./internal",
    "`sharedProvider` — Keeps one glue and one memory per compiled module for the whole process.",
    "after",
  ],
  ["./internal", "`toGwenWasmError` — Maps an export failure onto a typed error.", "after"],
  [
    "./internal",
    "`readInterpolatedTransform2D` — Writes the interpolated 2D sample for a slot into `out`.",
    "after",
  ],
  [
    "./internal",
    "`transformPairOf` — The history pair an engine published, or `null` when none is published.",
    "after",
  ],
  [
    "./internal",
    "`InterpolatedTransform2D` — Caller-owned sample whose fields the helper writes.",
    "after",
  ],
  ["./internal", "`TransformPair2D` — The last two committed 2D history buffers.", "after"],
  [
    "./node",
    "`loadGwenModule` — Compiles `gwen_core_bg.wasm` once per variant; a missing artefact rejects `CORE:WASM_LOAD_ERROR` and is not cached.",
    "after",
  ],
];
const roots = [];

afterEach(() => {
  while (roots.length > 0) rmSync(roots.pop(), { recursive: true, force: true });
});

function mark(subpath) {
  return `<!-- readme-exports:start ${subpath} generated by node scripts/readme-exports.mjs --write from public-api.snap.json. Do not edit. -->`;
}
function readmeOf(root, dir) {
  return readFileSync(path.join(root, "packages", dir, "README.md"), "utf8");
}
function copyPackages() {
  const root = mkdtempSync(path.join(scratch, "readme-regions-"));
  roots.push(root);
  for (const dir of PACKAGES) {
    const folder = path.join(root, "packages", dir);
    mkdirSync(folder, { recursive: true });
    for (const file of ["README.md", "public-api.snap.json"])
      cpSync(path.join(repo, "packages", dir, file), path.join(folder, file));
  }
  return root;
}

function assertCheckPasses(dir) {
  const result = spawnSync(process.execPath, [script, "--check", "--package", dir], {
    cwd: repo,
    encoding: "utf8",
  });
  assert.equal(result.stdout.trim(), JSON.stringify({ pass: true, findings: [], changed: [] }));
  assert.equal(result.status, 0, result.stderr);
}

test("check passes on the real app README", () => assertCheckPasses("app"));
test("check passes on the real camera-core README", () => assertCheckPasses("camera-core"));
test("check passes on the real core README", () => assertCheckPasses("core"));
test("check passes on the real kit README", () => assertCheckPasses("kit"));
test("check passes on the real math README", () => assertCheckPasses("math"));
test("check passes on the real physics-core README", () => assertCheckPasses("physics-core"));
test("check passes on the real physics2d README", () => assertCheckPasses("physics2d"));
test("check passes on the real physics3d-fracture README", () =>
  assertCheckPasses("physics3d-fracture"));
test("check passes on the real physics3d README", () => assertCheckPasses("physics3d"));
test("check passes on the real plugin-conformance README", () =>
  assertCheckPasses("plugin-conformance"));
test("check passes on the real renderer-core README", () => assertCheckPasses("renderer-core"));
test("check passes on the real schema README", () => assertCheckPasses("schema"));
test("check passes on the real vite README", () => assertCheckPasses("vite"));

test("check passes on the real repository for the 13 packages", () => {
  const result = spawnSync(process.execPath, [script, "--check"], { cwd: repo, encoding: "utf8" });
  assert.equal(result.stdout.trim(), JSON.stringify({ pass: true, findings: [], changed: [] }));
  assert.equal(result.status, 0, result.stderr);
});

test("write twice on the 13 READMEs reports no change", () => {
  const root = copyPackages();
  const before = PACKAGES.map((dir) => readmeOf(root, dir));
  for (let run = 0; run < 2; run += 1) {
    assert.deepEqual(generate({ mode: "write", root }), {
      pass: true,
      findings: [],
      changed: [],
    });
  }
  assert.deepEqual(
    PACKAGES.map((dir) => readmeOf(root, dir)),
    before,
  );
});

test("oxfmt leaves the 13 written READMEs unchanged", needsOxfmt, () => {
  const root = copyPackages();
  assert.deepEqual(generate({ mode: "write", root }), { pass: true, findings: [], changed: [] });
  const files = PACKAGES.map((dir) => path.join(root, "packages", dir, "README.md"));
  const result = spawnSync(oxfmt, ["--check", ...files], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stdout);
});

test("kit hand lines sit after their end mark", () => {
  const lines = readFileSync(path.join(repo, "packages/kit/README.md"), "utf8").split("\n");
  for (const [subpath, hand] of KIT_HAND_LINES) {
    const start = lines.indexOf(mark(subpath));
    assert.notEqual(start, -1, `no start mark for ${subpath}`);
    const end = lines.indexOf(END, start);
    assert.notEqual(end, -1, `no end mark for ${subpath}`);
    const at = lines.indexOf(hand);
    assert.equal(lines.lastIndexOf(hand), at, `${subpath} hand line appears twice`);
    assert.ok(at > end, `${subpath} hand line is not after its end mark`);
    const next = lines.findIndex((line, index) => index > end && line.startsWith("### "));
    assert.ok(next === -1 || at < next, `${subpath} hand line is past the next heading`);
  }
});

test("core README holds one region per snapshot subpath in snapshot order", () => {
  const snapshot = JSON.parse(
    readFileSync(path.join(repo, "packages/core/public-api.snap.json"), "utf8"),
  );
  const subpaths = Object.keys(snapshot);
  assert.equal(subpaths.length, 26);
  const lines = readFileSync(path.join(repo, "packages/core/README.md"), "utf8").split("\n");
  const from = lines.indexOf("## Public exports");
  assert.notEqual(from, -1, "no Public exports section");
  const section = lines.slice(from + 1);
  assert.deepEqual(
    section.filter((line) => line.startsWith("### ")),
    subpaths.map((subpath) => `### \`${subpath}\``),
  );
  assert.deepEqual(
    section.filter((line) => line.startsWith("<!-- readme-exports:start ")),
    subpaths.map(mark),
  );
  assert.equal(section.filter((line) => line === END).length, subpaths.length);
});

test("core hand lines sit after their end mark", () => {
  const lines = readFileSync(path.join(repo, "packages/core/README.md"), "utf8").split("\n");
  const placed = new Map();
  for (const [subpath, hand, place] of CORE_HAND_LINES) {
    const head = lines.indexOf(`### \`${subpath}\``);
    assert.notEqual(head, -1, `no heading for ${subpath}`);
    const start = lines.indexOf(mark(subpath), head);
    assert.notEqual(start, -1, `no start mark for ${subpath}`);
    const end = lines.indexOf(END, start);
    assert.notEqual(end, -1, `no end mark for ${subpath}`);
    const at = lines.indexOf(hand);
    assert.notEqual(at, -1, `${subpath} hand line is missing: ${hand}`);
    assert.equal(lines.lastIndexOf(hand), at, `${subpath} hand line appears twice`);
    if (place === "before") {
      assert.ok(at > head && at < start, `${subpath} hand line is not before its start mark`);
    } else {
      const next = lines.findIndex((line, index) => index > end && line.startsWith("### "));
      assert.ok(at > end, `${subpath} hand line is not after its end mark`);
      assert.ok(next === -1 || at < next, `${subpath} hand line is past the next heading`);
    }
    assert.ok(at > (placed.get(subpath) ?? -1), `${subpath} hand lines changed order`);
    placed.set(subpath, at);
  }
});

const OWN_FILE = "scripts/readme-regions.test.mjs";

/** Tracked files naming `word`, other than this test file. */
function trackedFilesNaming(word) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  );
  const run = spawnSync("git", ["grep", "-l", "-w", "-F", word, "--", ".", `:!${OWN_FILE}`], {
    cwd: repo,
    env,
    encoding: "utf8",
  });
  assert.ok(run.status === 0 || run.status === 1, `git grep failed: ${run.stderr}`);
  return run.stdout.split("\n").filter(Boolean);
}

test("the hand comparison test is deleted and no tracked file names it", () => {
  const deleted = "packages/core/tests/readme-public-exports.test.ts";
  assert.equal(existsSync(path.join(repo, deleted)), false, `${deleted} still exists`);
  assert.ok(
    trackedFilesNaming("readme-exports").includes("scripts/readme-exports.mjs"),
    "the search finds no tracked file naming readme-exports",
  );
  assert.deepEqual(trackedFilesNaming("readme-public-exports"), []);
});
