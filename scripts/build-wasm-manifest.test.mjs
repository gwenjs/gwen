import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { afterEach } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const CORE = "crates/gwen-core-wasm";
const FRACTURE = "crates/gwen-physics3d-fracture";
const TOOLCHAIN = { rust: "1.99.0", wasmPack: "0.13.1", wasmOpt: "133" };
const PLAIN = { dev: false, factory: false, lock: false };
const row = (fields) => ({
  crate: CORE,
  features: [],
  target: "web",
  outName: "gwen_core",
  optimize: true,
  dev: true,
  factory: true,
  lock: true,
  ...fields,
});
// The six real rows, in build order. A key is absent when it has no value.
const REAL_ROWS = [
  row({ name: "light", outDir: "packages/core/wasm/light" }),
  row({
    name: "physics2d",
    features: ["physics2d"],
    simdFeature: "physics2d-simd",
    targetFeature: "+simd128",
    outDir: "packages/core/wasm/physics2d",
  }),
  row({
    name: "physics3d",
    features: ["physics3d"],
    simdFeature: "physics3d-simd",
    targetFeature: "+simd128",
    outDir: "packages/core/wasm/physics3d",
  }),
  row({
    ...PLAIN,
    name: "build-tools",
    features: ["build-tools"],
    target: "nodejs",
    optimize: false,
    outDir: "packages/physics3d/build-tools",
  }),
  row({
    ...PLAIN,
    name: "physics3d-bvh",
    features: ["build-tools"],
    outDir: "packages/physics3d/wasm/bvh",
  }),
  row({
    ...PLAIN,
    name: "physics3d-fracture",
    crate: FRACTURE,
    outDir: "packages/physics3d-fracture/wasm",
    outName: "gwen_physics3d_fracture",
  }),
];
const EXTRA = row({
  name: "extra",
  features: ["extra-feat"],
  outDir: "packages/core/wasm/extra",
  lock: false,
});
const WITH_EXTRA = [...REAL_ROWS, EXTRA];
const temps = [];

afterEach(() => {
  while (temps.length > 0) fs.rmSync(temps.pop(), { recursive: true, force: true });
});

// Copy the script and its lib into a temp root called `name` that holds a fixture manifest, then
// dry run.
function dryRun(manifest, args = [], name = "repo") {
  const temp = fs.mkdtempSync(join(tmpdir(), "gwen-wasm-manifest-"));
  temps.push(temp);
  const tmp = join(temp, name);
  const bin = join(tmp, "bin");
  fs.mkdirSync(join(tmp, "scripts"), { recursive: true });
  fs.mkdirSync(bin);
  for (const name of ["build-wasm.sh", "lib-wasm-pin.sh"]) {
    fs.copyFileSync(join(root, "scripts", name), join(tmp, "scripts", name));
  }
  fs.writeFileSync(join(tmp, "wasm-size.json"), `${JSON.stringify(manifest)}\n`);
  for (const name of ["wasm-pack", "wasm-opt", "rustup", "rustc", "node"]) {
    fs.writeFileSync(join(bin, name), "#!/bin/sh\nexit 97\n", { mode: 0o755 });
  }
  const result = spawnSync("bash", ["scripts/build-wasm.sh", ...args], {
    cwd: tmp,
    encoding: "utf8",
    timeout: 30_000,
    env: {
      PATH: `${bin}:/usr/bin:/bin`,
      HOME: tmp,
      CARGO_HOME: join(tmp, "cargo-home"),
      GWEN_DRY_RUN: "1",
      TMPDIR: tmp,
    },
  });
  return { ...result, runs: runsOf(result.stdout) };
}

function runsOf(stdout) {
  const lines = String(stdout ?? "").split("\n");
  return lines.flatMap((line, i) => {
    if (!line.startsWith("run argv:")) return [];
    const env = (lines[i + 1] ?? "").replace(/^run env:\s*/, "").replace(/\\ /g, " ");
    return [{ argv: line.slice(9).trim(), env }];
  });
}
const isPack = (run) => /^wasm-pack(\s|$)/.test(run.argv);
const isOpt = (run) => /^wasm-opt(\s|$)/.test(run.argv);
const isBrowser = (run) => isPack(run) && run.argv.includes("packages/core/wasm/");
const inDir = (run, name) => new RegExp(`/wasm/${name}(?![-\\w])`).test(run.argv);
const manifest = (builds) => ({ toolchain: TOOLCHAIN, builds });

/** The `--out-dir` value of a wasm-pack run: the `%q`-quoted word before `--out-name`. */
function outDirOf(run) {
  const word = / --out-dir (.+?) --out-name /.exec(run.argv)?.[1];
  assert.ok(word, `no --out-dir value: ${run.argv}`);
  return word.replace(/^\$'(.*)'$/, "$1");
}
/**
 * True when the wasm-pack run writes in no `-dev` folder. Only the last folder of `--out-dir` is
 * read: a folder of the machine may end in `-dev` too.
 */
const writesNoDevDir = (run) => !outDirOf(run).split("/").at(-1).endsWith("-dev");

/** What a `--cell P2:S1` dry run of `WITH_EXTRA` gives, wherever the repository copy lives. */
function assertCellRuns(result) {
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const packs = result.runs.filter(isPack);
  assert.equal(packs.length, 4);
  for (const run of packs) {
    assert.equal(run.env.includes("-C target-feature=+simd128"), true, run.env);
    assert.equal(writesNoDevDir(run), true, run.argv);
  }
  const opts = result.runs.filter(isOpt);
  assert.equal(opts.length, 4);
  for (const run of opts) assert.match(run.argv, /(^|\s)-O3(\s|$)/);
  assert.equal(opts.filter((run) => inDir(run, "extra")).length, 1);
}

test("a fourth browser build in the manifest gives eight wasm-pack runs", () => {
  const result = dryRun(manifest(WITH_EXTRA));
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const browser = result.runs.filter(isBrowser);
  assert.equal(browser.length, 8, browser.map((run) => run.argv).join("\n"));
  const release = browser.filter((run) => inDir(run, "extra"));
  const dev = browser.filter((run) => inDir(run, "extra-dev"));
  assert.deepEqual([release.length, dev.length], [1, 1]);
  assert.match(release[0]?.argv ?? "", /--features extra-feat(\s|$)/);
  assert.equal(result.runs.filter(isPack).length, 11);
});

test("the fracture build gets --no-default-features", () => {
  const result = dryRun(manifest(REAL_ROWS));
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const fracture = result.runs.filter((run) => isPack(run) && run.argv.includes(FRACTURE));
  assert.equal(fracture.length, 1);
  assert.match(fracture[0]?.argv ?? "", /(^|\s)--no-default-features(\s|$)/);
});

test("--only with the new build gives one run", () => {
  const result = dryRun(manifest(WITH_EXTRA), ["--only", "extra"]);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const packs = result.runs.filter(isPack);
  assert.equal(packs.length, 1);
  assert.equal(inDir(packs[0], "extra"), true, packs[0]?.argv);
});

test("--only light exits 1 naming it when the manifest has no light row", () => {
  const rows = WITH_EXTRA.filter((entry) => entry.name !== "light");
  const result = dryRun(manifest(rows), ["--only", "light"]);
  assert.equal(result.status, 1);
  assert.equal(result.stderr.includes("light"), true, result.stderr);
  assert.equal(result.runs.filter(isPack).length, 0);
});

test("--only physics3d-bvh exits 1 naming it as not a factory build", () => {
  const result = dryRun(manifest(REAL_ROWS), ["--only", "physics3d-bvh"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /physics3d-bvh/);
  assert.match(result.stderr, /factory/);
  assert.equal(result.runs.filter(isPack).length, 0);
});

test("an empty builds list gives exit 0 and no wasm-pack run", () => {
  const result = dryRun(manifest([]));
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(result.runs.filter(isPack).length, 0);
});

test("a manifest without builds exits 1 naming builds", () => {
  const result = dryRun({ toolchain: TOOLCHAIN });
  assert.equal(result.status, 1);
  assert.equal(result.stderr.includes("builds"), true, result.stderr);
  assert.equal(result.runs.filter(isPack).length, 0);
});

test("a row without outDir exits 1 naming outDir", () => {
  const broken = { ...EXTRA };
  delete broken.outDir;
  const result = dryRun(manifest([...REAL_ROWS, broken]));
  assert.equal(result.status, 1);
  assert.equal(result.stderr.includes("outDir"), true, result.stderr);
  assert.equal(result.runs.filter(isPack).length, 0);
});

test("a row whose targetFeature is not a string exits 1 naming targetFeature", () => {
  const result = dryRun(manifest([...REAL_ROWS, { ...EXTRA, targetFeature: 128 }]));
  assert.equal(result.status, 1);
  assert.equal(result.stderr.includes("targetFeature"), true, result.stderr);
  assert.equal(result.runs.filter(isPack).length, 0);
});

test("--cell P2:S1 without --only builds every factory row with simd128 and -O3", () => {
  assertCellRuns(dryRun(manifest(WITH_EXTRA), ["--cell", "P2:S1"]));
});

test("--cell P2:S1 from a copy folder ending in -dev writes in no -dev folder", () => {
  const name = "copy-dev";
  const result = dryRun(manifest(WITH_EXTRA), ["--cell", "P2:S1"], name);
  assertCellRuns(result);
  const rows = WITH_EXTRA.filter((entry) => entry.factory);
  result.runs.filter(isPack).forEach((run, i) => {
    assert.equal(outDirOf(run).endsWith(`/${name}/${rows[i]?.outDir}`), true, run.argv);
  });
});

test("the out-dir check refuses the -dev folder of every dev copy", () => {
  const result = dryRun(manifest(WITH_EXTRA));
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const packs = result.runs.filter(isPack);
  assert.equal(packs.length, 11);
  const refused = packs.filter((run) => !writesNoDevDir(run));
  assert.deepEqual(
    refused.map((run) => outDirOf(run).replace(/^.*\/repo\//, "")),
    [
      "packages/core/wasm/light-dev",
      "packages/core/wasm/physics2d-dev",
      "packages/core/wasm/physics3d-dev",
      "packages/core/wasm/extra-dev",
    ],
  );
});

test("the real wasm-size.json lists the six full build rows in order", () => {
  const real = JSON.parse(fs.readFileSync(join(root, "wasm-size.json"), "utf8"));
  assert.deepEqual(real.builds, REAL_ROWS);
});

test("build-wasm.sh holds no build name", () => {
  const text = fs.readFileSync(join(root, "scripts/build-wasm.sh"), "utf8");
  const names =
    /\blight\b|physics[23]d|build-tools|bvh|fracture|crates\/gwen-physics3d|packages\/core\/wasm\/[a-z]/i;
  const hits = text
    .split("\n")
    .flatMap((line, i) => (names.test(line) ? [`${i + 1}: ${line}`] : []));
  assert.deepEqual(hits, []);
});

// The next tests read the real files: a fixture row would carry the fix in the test itself.
const realText = (file) => fs.readFileSync(join(root, file), "utf8");
const realManifest = () => JSON.parse(realText("wasm-size.json"));
const coreRows = () => realManifest().builds.filter((entry) => entry.outName === "gwen_core");

/** The lines of the `[name]` table of a TOML text, up to the next table header. */
function tomlTable(toml, name) {
  const lines = toml.split("\n");
  const start = lines.indexOf(`[${name}]`);
  if (start < 0) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("["));
  return end < 0 ? rest : rest.slice(0, end);
}

test("every gwen_core build comes from a cdylib-only crate and the release profile sets lto", () => {
  const rows = coreRows();
  assert.equal(rows.length, 5);
  const crateTypes = rows.map((entry) => [
    entry.name,
    tomlTable(realText(`${entry.crate}/Cargo.toml`), "lib").filter((line) =>
      line.startsWith("crate-type"),
    ),
  ]);
  assert.deepEqual(
    crateTypes,
    rows.map((entry) => [entry.name, ['crate-type = ["cdylib"]']]),
  );
  assert.equal(tomlTable(realText("Cargo.toml"), "profile.release").includes("lto = true"), true);
});

test("the dry run passes crates/gwen-core-wasm to every gwen_core wasm-pack run", () => {
  const result = dryRun(realManifest());
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const packs = result.runs.filter(
    (run) => isPack(run) && /--out-name gwen_core(\s|$)/.test(run.argv),
  );
  assert.equal(packs.length, 8);
  const elsewhere = packs.filter((run) => !/\/crates\/gwen-core-wasm(\s|$)/.test(run.argv));
  assert.deepEqual(
    elsewhere.map((run) => run.argv),
    [],
  );
});

test("the gwen_core crate forwards every feature a build row asks to gwen-core", () => {
  const rows = coreRows();
  assert.equal(rows.length, 5);
  const asked = rows.flatMap((entry) =>
    [...entry.features, ...(entry.simdFeature ? [entry.simdFeature] : [])].map((feature) => ({
      crate: entry.crate,
      feature,
    })),
  );
  assert.notEqual(asked.length, 0);
  const declared = asked.map(({ crate, feature }) =>
    tomlTable(realText(`${crate}/Cargo.toml`), "features").filter((line) =>
      line.startsWith(`${feature} = `),
    ),
  );
  assert.deepEqual(
    declared,
    asked.map(({ feature }) => [`${feature} = ["gwen-core/${feature}"]`]),
  );
});
