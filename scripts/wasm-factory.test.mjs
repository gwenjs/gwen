import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const releaseGlue = readFileSync(
  new URL("./fixtures/wasm-factory/release-light.js", import.meta.url),
  "utf8",
);
const devGlue = readFileSync(
  new URL("./fixtures/wasm-factory/dev-physics2d.js", import.meta.url),
  "utf8",
);

const REAL_TAIL = "export { initSync, __wbg_init as default };";
const WASM_URL_LINE = "export const wasmUrl = new URL('gwen_core_bg.wasm', import.meta.url);";
const REFUSED_DIRS = ["packages/physics3d/wasm/bvh", "packages/physics3d/build-tools"];

/**
 * @param {string} glueFile
 */
function glueOpts(glueFile) {
  return {
    variant: glueFile.startsWith("dev-") ? "physics2d" : "light",
    glueFile,
    wasmBindgenVersion: "0.2.117",
    buildId: "",
    fingerprint: "",
  };
}

async function loadFactory() {
  const url = new URL("./wasm-factory.mjs", import.meta.url);
  const loaded = await import(url).catch((error) => error);
  return loaded;
}

/**
 * Names of top-level `export class` and `export function` bindings.
 * Line scan, separate from the production `export (class|function)` rule.
 * @param {string} source
 * @returns {string[]}
 */
function glueApiNames(source) {
  /** @type {string[]} */
  const names = [];
  for (const line of source.split("\n")) {
    const className = /^export class ([A-Za-z_][A-Za-z0-9_]*)\b/.exec(line);
    if (className?.[1]) names.push(className[1]);
    const functionName = /^export function ([A-Za-z_][A-Za-z0-9_]*)\b/.exec(line);
    if (functionName?.[1]) names.push(functionName[1]);
  }
  return names;
}

/**
 * @param {unknown} value
 * @returns {{ js: string, names: string[] }}
 */
function readOutput(value) {
  if (typeof value !== "object" || value === null) return { js: "", names: [] };
  const js = "js" in value && typeof value.js === "string" ? value.js : "";
  const contract = "contract" in value ? value.contract : undefined;
  const names =
    typeof contract === "object" &&
    contract !== null &&
    "names" in contract &&
    Array.isArray(contract.names)
      ? contract.names.filter((name) => typeof name === "string")
      : [];
  return { js, names };
}

/**
 * Body of `export function createGlue()`, or "" when that function is absent.
 * @param {string} source
 */
function createGlueBody(source) {
  const at = source.indexOf("export function createGlue()");
  if (at < 0) return "";
  const open = source.indexOf("{", at);
  if (open < 0) return "";
  let depth = 0;
  let quote = "";
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i] ?? "";
    if (quote !== "") {
      if (ch === "\\") {
        i += 1;
        continue;
      }
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "/" && source[i + 1] === "/") {
      const nl = source.indexOf("\n", i);
      i = nl === -1 ? source.length : nl;
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open + 1, i);
    }
  }
  return "";
}

/**
 * Drops every top-level `export class` / `export function` declaration.
 * @param {string} source
 */
function stripExportedApi(source) {
  /** @type {string[]} */
  const kept = [];
  let skipping = false;
  let depth = 0;
  for (const line of source.split("\n")) {
    if (!skipping && /^export (class|function) /.test(line)) {
      skipping = true;
      depth = 0;
    }
    if (skipping) {
      let sawBrace = false;
      for (const ch of line) {
        if (ch === "{") {
          depth += 1;
          sawBrace = true;
        } else if (ch === "}") {
          depth -= 1;
          sawBrace = true;
        }
      }
      if (sawBrace && depth <= 0) skipping = false;
      continue;
    }
    kept.push(line);
  }
  return kept.join("\n");
}

/**
 * @param {unknown} loaded
 */
function requireTransform(loaded) {
  const transformGlue =
    typeof loaded === "object" && loaded !== null && "transformGlue" in loaded
      ? loaded.transformGlue
      : undefined;
  assert.equal(
    typeof transformGlue,
    "function",
    "scripts/wasm-factory.mjs must export transformGlue",
  );
  return /** @type {(source: string, opts: ReturnType<typeof glueOpts>) => unknown} */ (
    transformGlue
  );
}

test("release glue gives names derived from the glue", async () => {
  const transformGlue = requireTransform(await loadFactory());
  const { js, names } = readOutput(transformGlue(releaseGlue, glueOpts("release-light.js")));
  const line1 = js.split("\n")[0] ?? "";
  assert.deepEqual(names, glueApiNames(releaseGlue));
  assert.match(line1, /wasm-bindgen 0\.2\.117/);
  assert.match(line1, /release-light\.js/);
});

test("dev glue is accepted and exposes __wasm", async () => {
  const transformGlue = requireTransform(await loadFactory());
  const { js } = readOutput(transformGlue(devGlue, glueOpts("dev-physics2d.js")));
  assert.equal(js.includes("get __wasm() { return wasm; }"), true);
  assert.equal(js.includes("//#region"), false);
  assert.equal(js.includes("//#endregion"), false);
  assert.equal(js.includes("__wbindgen_start()"), true);
});

test("an extra top-level export fails and names the line", async () => {
  const transformGlue = requireTransform(await loadFactory());
  const source = `${releaseGlue.endsWith("\n") ? releaseGlue : `${releaseGlue}\n`}export const x = 1\n`;
  const line = source.split("\n").findIndex((row) => row === "export const x = 1") + 1;
  let message = "";
  try {
    transformGlue(source, glueOpts("release-light.js"));
  } catch (error) {
    if (error instanceof Error) message = error.message;
  }
  assert.match(
    message,
    new RegExp(`^\\[wasm-factory\\] unexpected top-level:? line ${line}: export const x = 1$`),
  );
});

test("a different tail fails", async () => {
  const transformGlue = requireTransform(await loadFactory());
  const lines = releaseGlue.split("\n");
  const at = lines.findIndex((line) => line === REAL_TAIL);
  assert.equal(at >= 0, true, "fixture tail missing");
  lines[at] = "export { initSync };";
  let message = "";
  try {
    transformGlue(lines.join("\n"), glueOpts("release-light.js"));
  } catch (error) {
    if (error instanceof Error) message = error.message;
  }
  assert.match(message, /tail/);
});

test("the bvh and build-tools outputs are refused", async () => {
  // The CLI runs a copy under tmp. A missed refusal must not write the real tree.
  const sandbox = mkdtempSync(join(tmpdir(), "wasm-factory-sandbox-"));
  const accepted = mkdtempSync(join(tmpdir(), "wasm-factory-out-"));
  const linkDir = mkdtempSync(join(tmpdir(), "wasm-factory-link-"));
  const link = join(linkDir, "bvh");
  const started = process.cwd();
  try {
    mkdirSync(join(sandbox, "scripts"), { recursive: true });
    for (const marker of REFUSED_DIRS) {
      mkdirSync(join(sandbox, marker), { recursive: true });
    }
    const script = join(sandbox, "scripts", "wasm-factory.mjs");
    copyFileSync(join(repoRoot, "scripts", "wasm-factory.mjs"), script);
    const physics3d = join(sandbox, "packages", "physics3d");

    /**
     * @param {string} outDir
     * @param {string} [cwd]
     */
    const assertRefused = (outDir, cwd = sandbox) => {
      const result = spawnSync(process.execPath, [script, outDir], {
        cwd,
        encoding: "utf8",
      });
      const stderr = `${result.stderr ?? ""}`;
      assert.equal(
        result.status === 1 && stderr.includes("[wasm-factory]") && stderr.includes(outDir),
        true,
        `outDir=${outDir} cwd=${cwd} status=${String(result.status)} stderr=${stderr}`,
      );
    };

    for (const outDir of REFUSED_DIRS) {
      assertRefused(outDir);
    }
    assertRefused("packages/physics3d/wasm/../wasm/bvh");
    assertRefused("packages/physics3d//wasm/bvh");
    assertRefused("packages/physics3d/build-tools/");
    for (const marker of REFUSED_DIRS) {
      assertRefused(join(sandbox, marker));
      assertRefused(`${marker}/sub`);
    }
    assertRefused("wasm/bvh", physics3d);
    assertRefused("build-tools", physics3d);

    const acceptedRun = spawnSync(process.execPath, [script, accepted], {
      cwd: sandbox,
      encoding: "utf8",
    });
    const acceptedErr = `${acceptedRun.stderr ?? ""}`;
    assert.equal(acceptedRun.status, 1, acceptedErr);
    assert.equal(acceptedErr.includes("refused"), false, acceptedErr);
    assert.equal(acceptedErr.includes("gwen_core.js"), true, acceptedErr);
    assert.equal(acceptedErr.includes("no such file or directory"), true, acceptedErr);

    // The sandbox copy's ROOT is the sandbox, so nothing git-ignored is required.
    const { isRefusedOutDir } = await import(pathToFileURL(script).href);
    assert.equal(
      typeof isRefusedOutDir,
      "function",
      "scripts/wasm-factory.mjs must export isRefusedOutDir",
    );

    try {
      process.chdir(sandbox);
      assert.equal(isRefusedOutDir("packages/physics3d/wasm/../wasm/bvh"), true);
      assert.equal(isRefusedOutDir("packages/physics3d//wasm/bvh"), true);
      assert.equal(isRefusedOutDir("packages/physics3d/build-tools/"), true);
      for (const marker of REFUSED_DIRS) {
        assert.equal(isRefusedOutDir(join(sandbox, marker)), true);
        assert.equal(isRefusedOutDir(`${marker}/sub`), true);
        assert.equal(isRefusedOutDir(`./${marker}/.`), true);
      }
      assert.equal(isRefusedOutDir("packages/physics3d/wasm/bvh-other"), false);
      assert.equal(isRefusedOutDir("packages/physics3d/build-tools-x"), false);
      assert.equal(isRefusedOutDir("packages/core/wasm/light"), false);
      assert.equal(isRefusedOutDir("packages/physics3d/wasm"), false);
      assert.equal(isRefusedOutDir(accepted), false);

      symlinkSync(join(sandbox, "packages/physics3d/wasm/bvh"), link);
      assert.equal(isRefusedOutDir(link), true);
      assert.equal(isRefusedOutDir(join(link, "new", "deeper")), true);

      process.chdir(physics3d);
      assert.equal(isRefusedOutDir("wasm/bvh"), true);
      assert.equal(isRefusedOutDir("build-tools"), true);
    } finally {
      process.chdir(started);
    }
  } finally {
    process.chdir(started);
    rmSync(linkDir, { recursive: true, force: true });
    rmSync(sandbox, { recursive: true, force: true });
    rmSync(accepted, { recursive: true, force: true });
  }
});

test("wasmUrl is a top-level literal and import.meta.url is gone from createGlue", async () => {
  const transformGlue = requireTransform(await loadFactory());
  const { js } = readOutput(transformGlue(releaseGlue, glueOpts("release-light.js")));
  const body = createGlueBody(js);
  assert.equal(js.split("\n").includes(WASM_URL_LINE), true);
  assert.equal(body.length > 0 && !body.includes("import.meta.url"), true);
  assert.equal(js.includes("CORE:WASM_LOAD_ERROR"), true);
  assert.equal(js.includes("createGlue().init() needs { module_or_path }"), true);
});

test("a glue with no exported class fails", async () => {
  const transformGlue = requireTransform(await loadFactory());
  const source = stripExportedApi(releaseGlue);
  assert.equal(glueApiNames(source).length, 0);
  let message = "";
  try {
    transformGlue(source, glueOpts("release-light.js"));
  } catch (error) {
    if (error instanceof Error) message = error.message;
  }
  assert.equal(message, "[wasm-factory] no exported API");
});

function emptyModule() {
  return Uint8Array.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
}

/**
 * @param {{ fingerprint?: Uint8Array, build?: Uint8Array[] }} sections
 */
async function writeVariantDir(sections) {
  const { appendCustomSection } = await import("./wasm-build-id.mjs");
  const outDir = mkdtempSync(join(tmpdir(), "wasm-factory-id-"));
  copyFileSync(
    join(repoRoot, "scripts/fixtures/wasm-factory/release-light.js"),
    join(outDir, "gwen_core.js"),
  );
  writeFileSync(join(outDir, "gwen_core.d.ts"), "export {};\n");
  let wasm = emptyModule();
  if (sections.fingerprint)
    wasm = appendCustomSection(wasm, "gwen.fingerprint", sections.fingerprint);
  for (const payload of sections.build ?? [])
    wasm = appendCustomSection(wasm, "gwen.build", payload);
  const wasmFile = join(outDir, "gwen_core_bg.wasm");
  writeFileSync(wasmFile, wasm);
  return { outDir, wasmFile };
}

/**
 * @param {string} outDir
 */
function runFactoryCli(outDir) {
  return spawnSync(process.execPath, [join(repoRoot, "scripts/wasm-factory.mjs"), outDir], {
    encoding: "utf8",
  });
}

const fingerprintText = new TextEncoder().encode("gwen-core;variant=light;abi=1;profile=release");

test("a binary without gwen.build fails the factory build", async () => {
  const { outDir, wasmFile } = await writeVariantDir({ fingerprint: fingerprintText });
  try {
    const result = runFactoryCli(outDir);
    assert.equal(result.status, 1);
    assert.equal(
      result.stderr.includes(
        `[wasm-factory] ${wasmFile}: expected one gwen.build section, found 0`,
      ),
      true,
      result.stderr ?? "",
    );
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

test("a binary without gwen.fingerprint fails the factory build", async () => {
  const { outDir, wasmFile } = await writeVariantDir({
    build: [new TextEncoder().encode("ab".repeat(32))],
  });
  try {
    const result = runFactoryCli(outDir);
    assert.equal(result.status, 1);
    assert.equal(
      result.stderr.includes(
        `[wasm-factory] ${wasmFile}: expected one gwen.fingerprint section, found 0`,
      ),
      true,
      result.stderr ?? "",
    );
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

test("a binary with two gwen.fingerprint sections fails", async () => {
  const { appendCustomSection } = await import("./wasm-build-id.mjs");
  const { outDir, wasmFile } = await writeVariantDir({
    fingerprint: fingerprintText,
    build: [new TextEncoder().encode("ab".repeat(32))],
  });
  try {
    const wasmFileBytes = readFileSync(wasmFile);
    writeFileSync(
      wasmFile,
      appendCustomSection(wasmFileBytes, "gwen.fingerprint", new TextEncoder().encode("second")),
    );
    const result = runFactoryCli(outDir);
    assert.equal(result.status, 1);
    assert.equal(
      result.stderr.includes(
        `[wasm-factory] ${wasmFile}: expected one gwen.fingerprint section, found 2`,
      ),
      true,
      result.stderr ?? "",
    );
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

test("a binary with two gwen.build sections fails", async () => {
  const planted = new TextEncoder().encode("ab".repeat(32));
  const { outDir, wasmFile } = await writeVariantDir({
    fingerprint: fingerprintText,
    build: [planted, planted],
  });
  try {
    const result = runFactoryCli(outDir);
    assert.equal(result.status, 1);
    assert.equal(
      result.stderr.includes(
        `[wasm-factory] ${wasmFile}: expected one gwen.build section, found 2`,
      ),
      true,
      result.stderr ?? "",
    );
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

test("transformGlue refuses a missing buildId", async () => {
  const transformGlue = requireTransform(await loadFactory());
  const options = { ...glueOpts("release-light.js") };
  delete options.buildId;
  assert.throws(() => transformGlue(releaseGlue, options), {
    message: "[wasm-factory] buildId: line 0: expected a string",
  });
});

test("CONTRACT.buildId equals the gwen.build section", async () => {
  const { createHash } = await import("node:crypto");
  const planted = "ab".repeat(32);
  const { outDir, wasmFile } = await writeVariantDir({
    fingerprint: fingerprintText,
    build: [new TextEncoder().encode(planted)],
  });
  try {
    const fileHash = createHash("sha256").update(readFileSync(wasmFile)).digest("hex");
    assert.notEqual(planted, fileHash);
    const result = runFactoryCli(outDir);
    assert.equal(result.status, 0, result.stderr ?? "");
    const factoryPath = join(outDir, "gwen_core_factory.js");
    const loaded = await import(pathToFileURL(factoryPath).href);
    assert.equal(loaded.CONTRACT.buildId, planted);
    const dts = readFileSync(join(outDir, "gwen_core_factory.d.ts"), "utf8");
    assert.equal(dts.includes("readonly buildId: string"), true);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});
test("the dev-checked glue of each variant transforms", async (t) => {
  const variants = ["light", "physics2d", "physics3d"];
  const wasmDir = join(repoRoot, "packages/core/wasm");
  const glue = (name) => join(wasmDir, name, "gwen_core.js");
  if (!existsSync(join(wasmDir, "light", "gwen_core_bg.wasm"))) {
    process.stdout.write("skip: release artefacts absent\n");
    t.skip("release artefacts absent");
    return;
  }
  for (const variant of variants) {
    const dir = join(wasmDir, `${variant}-dev`);
    assert.equal(existsSync(dir), true, "run pnpm build:wasm");
    assert.equal(existsSync(join(dir, "gwen_core_bg.wasm")), true, "run pnpm build:wasm");
    assert.equal(existsSync(join(dir, "gwen_core.js")), true, "run pnpm build:wasm");
    assert.equal(existsSync(join(dir, "gwen_core_factory.js")), true, "run pnpm build:wasm");
  }
  const transformGlue = requireTransform(await loadFactory());
  for (const variant of variants) {
    const source = readFileSync(glue(`${variant}-dev`), "utf8");
    const wasm = new WebAssembly.Module(
      readFileSync(glue(`${variant}-dev`).replace(/\.js$/, "_bg.wasm")),
    );
    const parts = (name) => WebAssembly.Module.customSections(wasm, name);
    assert.equal(parts("gwen.fingerprint").length, 1, variant);
    assert.equal(parts("gwen.build").length, 1, variant);
    const fingerprint = new TextDecoder().decode(parts("gwen.fingerprint")[0]);
    const buildId = new TextDecoder().decode(parts("gwen.build")[0]);
    const glueFile = `${variant}-dev/gwen_core.js`;
    const opts = { ...glueOpts(glueFile), variant, glueFile, buildId, fingerprint };
    const { js, names } = readOutput(transformGlue(source, opts));
    assert.equal(js.includes("export function createGlue()"), true, variant);
    assert.equal(fingerprint.includes("profile=dev"), true, fingerprint);
    assert.deepEqual(names, glueApiNames(source));
  }
});

test("the factory drops every JSDoc block and keeps the code around it", async () => {
  const transformGlue = requireTransform(await loadFactory());
  const marker = "export class Engine {";
  assert.equal(devGlue.includes(marker), true, "fixture class missing");
  const source = devGlue.replace(
    marker,
    [
      "// keep this line comment",
      "/** one line doc */",
      "/**",
      " * many",
      " * lines",
      " */",
      marker,
      "  /**",
      "   * indented doc",
      "   */",
    ].join("\n"),
  );
  const { js, names } = readOutput(transformGlue(source, glueOpts("dev-physics2d.js")));
  assert.equal(js.includes("/**"), false, "a JSDoc block is still in the factory");
  for (const text of [
    "one line doc",
    "many",
    "indented doc",
    "Main engine exported to JavaScript",
  ]) {
    assert.equal(js.includes(text), false, `the doc text "${text}" is still in the factory`);
  }
  for (const code of [
    "// keep this line comment",
    "class Engine {",
    "wasm.__wbg_engine_free(ptr, 0);",
  ]) {
    assert.equal(js.includes(code), true, `"${code}" was dropped`);
  }
  assert.deepEqual(names, glueApiNames(devGlue));
});
