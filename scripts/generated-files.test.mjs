import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { findDiffViolations } from "./check-diff-hygiene.mjs";
import { gitEnv, generatedPaths } from "./generated-files.mjs";
import { checks } from "./repo-checks.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const script = path.join(repo, "scripts/generated-files.mjs");
const RANGES = "packages/schema/src/framework-ranges.generated.ts";
const MARK = "// @generated\n";
const LISTED = [
  "internals-docs/structure.md",
  "packages/app/public-api.snap.json",
  "packages/camera-core/public-api.snap.json",
  "packages/core/bench/fixtures/system-iteration.optimized.ts",
  "packages/core/public-api.snap.json",
  "packages/core/src/engine/expected-abi.generated.ts",
  "packages/kit/public-api.snap.json",
  "packages/math/public-api.snap.json",
  "packages/physics-core/public-api.snap.json",
  "packages/physics2d/public-api.snap.json",
  "packages/physics3d-fracture/public-api.snap.json",
  "packages/physics3d/public-api.snap.json",
  "packages/plugin-conformance/public-api.snap.json",
  "packages/plugin-conformance/src/framework-entries.generated.ts",
  "packages/renderer-core/public-api.snap.json",
  "packages/schema/public-api.snap.json",
  "packages/schema/src/framework-ranges.generated.ts",
  "packages/vite/public-api.snap.json",
  "packages/vite/src/core-variant.generated.ts",
  "scripts/wasm-factory.golden.json",
  "scripts/wasm-interface/light.lock.json",
  "scripts/wasm-interface/physics2d.lock.json",
  "scripts/wasm-interface/physics3d.lock.json",
];
const needsTypescript = {
  skip:
    process.env.GITHUB_JOB === "agent-hygiene"
      ? "the agent-hygiene job has no node_modules"
      : false,
};

function run(args, cwd = repo) {
  return spawnSync(process.execPath, [script, ...args], { cwd, encoding: "utf8", env: gitEnv() });
}

function initRepo() {
  const dir = mkdtempSync(path.join(tmpdir(), "generated-files-"));
  const env = gitEnv();
  const git = (args) => {
    const result = spawnSync("git", args, { cwd: dir, env, encoding: "utf8" });
    if (result.status !== 0) throw new Error(`${args.join(" ")}\n${result.stderr}`);
  };
  git(["init", "-b", "main"]);
  git(["config", "user.email", "generated@example.com"]);
  git(["config", "user.name", "generated"]);
  git(["config", "commit.gpgsign", "false"]);
  git(["config", "core.hooksPath", "/dev/null"]);
  return {
    dir,
    commit(message) {
      git(["add", "-A"]);
      git(["commit", "-m", message]);
    },
  };
}

function marks(files, check) {
  const repoDir = initRepo();
  try {
    for (const [name, text] of Object.entries(files))
      writeFileSync(path.join(repoDir.dir, name), text);
    repoDir.commit("add");
    check(run(["--marks", "--root", repoDir.dir]), repoDir);
  } finally {
    rmSync(repoDir.dir, { recursive: true, force: true });
  }
}

function withTemp(prefix, fn) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the real repository has no mark error", () => {
  const result = run(["--marks"]);
  assert.equal(result.status, 0, result.stderr);
});

test("the expected abi file is listed generated and starts with the mark", () => {
  const rel = "packages/core/src/engine/expected-abi.generated.ts";
  assert.deepEqual(generatedPaths(repo, [rel]), [rel]);
  assert.ok(readFileSync(path.join(repo, rel), "utf8").startsWith(MARK));
});

test("a listed JSON file without header passes", () => {
  marks({ ".gitattributes": "data.json generated\n", "data.json": "{}\n" }, (result) => {
    assert.equal(result.status, 0, result.stderr);
  });
});

test("removing one list entry fails the mark check", () => {
  marks(
    { ".gitattributes": "out.ts generated\n", "out.ts": `${MARK}export const a = 1;\n` },
    (listed, repoDir) => {
      assert.equal(listed.status, 0, listed.stderr);
      writeFileSync(path.join(repoDir.dir, ".gitattributes"), "");
      repoDir.commit("remove");
      const result = run(["--marks", "--root", repoDir.dir]);
      assert.equal(result.status, 1);
      assert.match(result.stderr ?? "", /out\.ts/);
    },
  );
});

test("a listed file without the header fails", () => {
  marks({ ".gitattributes": "out.ts generated\n", "out.ts": "export const a = 1;\n" }, (result) => {
    assert.equal(result.status, 1);
    assert.match(result.stderr ?? "", /out\.ts/);
  });
});

test("a header on line 3 is an error", () => {
  marks(
    {
      ".gitattributes": "out.ts generated\n",
      "out.ts": `export const a = 1;\nexport const b = 2;\n${MARK}`,
    },
    (result) => {
      assert.equal(result.status, 1);
      assert.match(result.stderr ?? "", /out\.ts/);
    },
  );
});

test("an unlisted file with the header fails", () => {
  marks({ "out.ts": `${MARK}export const a = 1;\n` }, (result) => {
    assert.equal(result.status, 1);
    assert.match(result.stderr ?? "", /out\.ts/);
  });
});

test("a string with the sentence and a Cargo.lock line 1 pass", () => {
  const sentence = "Generated by scripts/generate-framework-ranges.mjs from inputs. Do not edit.";
  marks(
    {
      "note.ts": `export const text = ${JSON.stringify(sentence)};\n`,
      "Cargo.lock": "# This file is automatically @generated by Cargo.\nversion = 4\n",
    },
    (result) => {
      assert.equal(result.status, 0, result.stderr);
    },
  );
});

function copyRanges(dir) {
  for (const rel of [".release-please-manifest.json", "release-please-config.json", RANGES]) {
    const to = path.join(dir, rel);
    mkdirSync(path.dirname(to), { recursive: true });
    cpSync(path.join(repo, rel), to);
  }
  return path.join(dir, RANGES);
}

test("check exits 1 after one changed character and names file and command", () => {
  withTemp("generated-check-", (dir) => {
    const file = copyRanges(dir);
    const before = readFileSync(file, "utf8");
    const mutated = `${before.slice(0, 10)}X${before.slice(11)}`;
    writeFileSync(file, mutated);
    const result = run(["--root", dir, "--only", "ranges", "--check"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr ?? "", /framework-ranges\.generated\.ts/);
    assert.match(result.stderr ?? "", /node scripts\/generated-files\.mjs --write/);
    assert.equal(readFileSync(file, "utf8"), mutated);
  });
});

test("check exits 1 when a generated file is missing", () => {
  withTemp("generated-missing-", (dir) => {
    const file = copyRanges(dir);
    rmSync(file);
    const result = run(["--root", dir, "--only", "ranges", "--check"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr ?? "", /framework-ranges\.generated\.ts/);
    assert.match(result.stderr ?? "", /node scripts\/generated-files\.mjs --write/);
    assert.equal(existsSync(file), false);
  });
});

test("generatedPaths returns the listed paths", () => {
  assert.deepEqual(generatedPaths(repo, [...LISTED, "README.md"]), LISTED);
});

function porcelain() {
  const result = spawnSync("git", ["status", "--porcelain"], {
    cwd: repo,
    encoding: "utf8",
    env: gitEnv(),
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

test("write on a clean checkout changes nothing", needsTypescript, () => {
  const before = porcelain();
  const first = run(["--write"]);
  assert.equal(first.status, 0, first.stderr);
  assert.equal(porcelain(), before);
  const second = run(["--write"]);
  assert.equal(second.status, 0, second.stderr);
  assert.equal(porcelain(), before);
});

function copyInputs(dest) {
  for (const rel of [
    ".release-please-manifest.json",
    "release-please-config.json",
    "wasm-size.json",
  ]) {
    cpSync(path.join(repo, rel), path.join(dest, rel));
  }
  for (const name of readdirSync(path.join(repo, "packages"))) {
    const abs = path.join(repo, "packages", name);
    if (!statSync(abs).isDirectory()) continue;
    const snap = `packages/${name}/public-api.snap.json`;
    if (existsSync(path.join(repo, snap))) {
      mkdirSync(path.dirname(path.join(dest, snap)), { recursive: true });
      cpSync(path.join(repo, snap), path.join(dest, snap));
      const readme = `packages/${name}/README.md`;
      if (existsSync(path.join(repo, readme))) {
        cpSync(path.join(repo, readme), path.join(dest, readme));
      }
    }
    const src = path.join(abs, "src");
    if (!existsSync(src)) continue;
    cpSync(src, path.join(dest, "packages", name, "src"), {
      recursive: true,
      filter: (item) => {
        const rel = item.split(path.sep).join("/");
        return (
          !rel.split("/").some((part) => part === "node_modules" || part === "dist") &&
          !rel.endsWith(".wasm")
        );
      },
    });
  }
}

function buildArtifacts(dir) {
  /** @type {string[]} */
  const found = [];
  const walk = (abs) => {
    for (const name of readdirSync(abs)) {
      const full = path.join(abs, name);
      if (name === "dist" || name.endsWith(".wasm")) found.push(full);
      else if (statSync(full).isDirectory()) walk(full);
    }
  };
  walk(dir);
  return found;
}

test("check needs no WASM and no build output", needsTypescript, () => {
  withTemp("generated-inputs-", (dir) => {
    copyInputs(dir);
    assert.deepEqual(buildArtifacts(dir), []);
    const result = run(["--check", "--root", dir]);
    assert.equal(result.status, 0, result.stderr);
  });
});

test("lint registers both checks", () => {
  assert.ok(checks.includes("node scripts/generated-files.mjs --marks"));
  assert.ok(checks.includes("node scripts/generated-files.mjs --check"));
});

const WASM_INTERFACE_LOCKS = [
  "scripts/wasm-interface/light.lock.json",
  "scripts/wasm-interface/physics2d.lock.json",
  "scripts/wasm-interface/physics3d.lock.json",
];

test("the three wasm interface locks are listed generated and hold no header", () => {
  const keys = [
    "build",
    "wasmBindgen",
    "names",
    "rawExports",
    "imports",
    "js",
    "wasm",
    "dts",
    "fallible",
  ];
  for (const rel of WASM_INTERFACE_LOCKS) {
    assert.equal(LISTED.includes(rel), true, rel);
    assert.deepEqual(generatedPaths(repo, [rel]), [rel]);
    const file = path.join(repo, rel);
    const text = existsSync(file) ? readFileSync(file, "utf8") : "";
    const newline = text.indexOf("\n");
    const header = newline === -1 ? text : text.slice(0, newline);
    assert.equal(/^(\/\/|#|<!--)\s*@generated\b/.test(header), false, rel);
    const parsed = text.startsWith("{") ? JSON.parse(text) : {};
    assert.deepEqual(Object.keys(parsed), keys, rel);
  }
});

const errorsTable = path.join(repo, "scripts/errors-table.mjs");
const errorsCommand = "node scripts/errors-table.mjs --write";
const constantsFile = "packages/demo/src/errors.generated.ts";
const englishPage = "docs/api/errors.md";

function tableFixture(dir) {
  const body = {
    prefix: "DEMO",
    const: "DemoCodes",
    codes: [{ name: "ONE", kind: "listed" }],
  };
  mkdirSync(path.join(dir, "packages/demo/src"), { recursive: true });
  writeFileSync(path.join(dir, "packages/demo/errors.table.json"), `${JSON.stringify(body)}\n`);
  const open = `<!-- errors-table:start DEMO | ${errorsCommand} -->`;
  const close = "<!-- errors-table:end DEMO -->";
  const page = `## @gwenjs/demo\n\n${open}\n${close}\n`;
  mkdirSync(path.join(dir, "docs/api"), { recursive: true });
  mkdirSync(path.join(dir, "docs/fr/api"), { recursive: true });
  writeFileSync(path.join(dir, englishPage), page);
  writeFileSync(path.join(dir, "docs/fr/api/errors.md"), page);
}

function writeTable(dir) {
  const result = spawnSync(process.execPath, [errorsTable, "--write", "--root", dir], {
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
}

function generatedHeader() {
  const repoDir = initRepo();
  const root = repoDir.dir;
  writeFileSync(
    path.join(root, ".gitattributes"),
    readFileSync(path.join(repo, ".gitattributes"), "utf8"),
  );
  for (const name of ["alpha", "beta"]) {
    const file = path.join(root, "packages", name, "src/errors.generated.ts");
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, "// @generated\n");
  }
  repoDir.commit("add");
  return { repoDir, root };
}

test("errors writer writes then checks one table", () => {
  withTemp("generated-errors-write-", (dir) => {
    tableFixture(dir);
    const written = run(["--write", "--only", "errors", "--root", dir]);
    assert.equal(written.status, 0, written.stderr);
    assert.equal(existsSync(path.join(dir, constantsFile)), true);
    const checked = run(["--check", "--only", "errors", "--root", dir]);
    assert.equal(checked.status, 0, checked.stderr);
  });
});

test("errors check names the constants file and the command after one changed character", () => {
  withTemp("generated-errors-const-", (dir) => {
    tableFixture(dir);
    writeTable(dir);
    const file = path.join(dir, constantsFile);
    const before = readFileSync(file, "utf8");
    const mutated = `${before.slice(0, 10)}X${before.slice(11)}`;
    writeFileSync(file, mutated);
    const result = run(["--check", "--only", "errors", "--root", dir]);
    assert.equal(result.status, 1);
    assert.match(result.stderr ?? "", /packages\/demo\/src\/errors\.generated\.ts/);
    assert.match(result.stderr ?? "", /node scripts\/errors-table\.mjs --write/);
    assert.equal(readFileSync(file, "utf8"), mutated);
  });
});

test("errors check names the page and the command after one changed region character", () => {
  withTemp("generated-errors-page-", (dir) => {
    tableFixture(dir);
    writeTable(dir);
    const file = path.join(dir, englishPage);
    const before = readFileSync(file, "utf8");
    const mutated = before.replace("DEMO:ONE", "DEMO:ONe");
    assert.notEqual(mutated, before);
    writeFileSync(file, mutated);
    const result = run(["--check", "--only", "errors", "--root", dir]);
    assert.equal(result.status, 1);
    assert.match(result.stderr ?? "", /docs\/api\/errors\.md/);
    assert.match(result.stderr ?? "", /node scripts\/errors-table\.mjs --write/);
    assert.equal(readFileSync(file, "utf8"), mutated);
  });
});

test("only errors runs that writer alone", () => {
  withTemp("generated-errors-only-", (dir) => {
    tableFixture(dir);
    const result = run(["--write", "--only", "errors", "--root", dir]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(existsSync(path.join(dir, constantsFile)), true);
  });
});

test("unknown only names the three writers", () => {
  const result = run(["--check", "--only", "nope"]);
  assert.equal(result.status, 1);
  const stderr = result.stderr ?? "";
  assert.match(stderr, /ranges/);
  assert.match(stderr, /entries/);
  assert.match(stderr, /errors/);
});

test("marks accept errors.generated.ts in two packages", () => {
  const holder = generatedHeader();
  try {
    const result = run(["--marks", "--root", holder.root]);
    assert.equal(result.status, 0, result.stderr);
  } finally {
    rmSync(holder.root, { recursive: true, force: true });
  }
});

test("marks refuse errors.generated.ts when the pattern is removed", () => {
  const holder = generatedHeader();
  try {
    const first = run(["--marks", "--root", holder.root]);
    assert.equal(first.status, 0, first.stderr);
    const attr = readFileSync(path.join(holder.root, ".gitattributes"), "utf8");
    const next = attr
      .split("\n")
      .filter((line) => !line.includes("errors.generated.ts"))
      .join("\n");
    writeFileSync(path.join(holder.root, ".gitattributes"), next);
    holder.repoDir.commit("remove");
    const result = run(["--marks", "--root", holder.root]);
    assert.equal(result.status, 1);
    assert.match(result.stderr ?? "", /packages\/alpha\/src\/errors\.generated\.ts/);
  } finally {
    rmSync(holder.root, { recursive: true, force: true });
  }
});

test("a cast in errors.generated.ts gives no diff hygiene hit and one in an unlisted path does", () => {
  const holder = generatedHeader();
  try {
    const listed = "packages/core/src/errors.generated.ts";
    const other = "packages/core/src/hand.ts";
    const cast = ["as", "unknown", "as"].join(" ");
    const line = `const value = input ${cast} string;`;
    const hunk = (file) =>
      [
        `diff --git a/${file} b/${file}`,
        "--- /dev/null",
        `+++ b/${file}`,
        "@@ -0,0 +1,1 @@",
        `+${line}`,
      ].join("\n");
    const generated = new Set(generatedPaths(holder.root, [listed, other]));
    const hits = findDiffViolations(`${hunk(listed)}\n${hunk(other)}`, [], null, generated);
    assert.deepEqual(
      hits.filter((hit) => hit.file === listed),
      [],
    );
    assert.equal(hits.filter((hit) => hit.file === other).length, 1);
  } finally {
    rmSync(holder.root, { recursive: true, force: true });
  }
});

test("the formatter ignores errors.table.json", () => {
  const cfg = JSON.parse(readFileSync(path.join(repo, ".oxfmtrc.json"), "utf8"));
  assert.ok(cfg.ignorePatterns.includes("packages/*/errors.table.json"));
  const bin = path.join(repo, "node_modules/.bin/oxfmt");
  if (!existsSync(bin)) return;
  withTemp("generated-oxfmt-", (dir) => {
    writeFileSync(path.join(dir, ".oxfmtrc.json"), readFileSync(path.join(repo, ".oxfmtrc.json")));
    const entry = [
      '    {"name": "ONE",',
      '    "kind": "listed",',
      '    "key": "One",',
      '    "en": {"cause": "c"}}',
    ];
    assert.equal(entry.length, 4);
    const text = [
      "{",
      '  "prefix": "DEMO",',
      '  "const": "DemoCodes",',
      '  "codes": [',
      ...entry,
      "  ]",
      "}",
      "",
    ].join("\n");
    mkdirSync(path.join(dir, "packages/demo"), { recursive: true });
    writeFileSync(path.join(dir, "packages/demo/errors.table.json"), text);
    const result = spawnSync(bin, ["--check", "."], { cwd: dir, encoding: "utf8" });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  });
});

test("errors check passes on the real repository", () => {
  const result = run(["--check", "--only", "errors"]);
  assert.equal(result.status, 0, result.stderr);
});

test("plain check runs the errors writer first", () => {
  withTemp("generated-errors-plain-", (dir) => {
    tableFixture(dir);
    writeTable(dir);
    const file = path.join(dir, constantsFile);
    const before = readFileSync(file, "utf8");
    const mutated = `${before.slice(0, 10)}X${before.slice(11)}`;
    writeFileSync(file, mutated);
    const result = run(["--check", "--root", dir]);
    assert.equal(result.status, 1);
    assert.match(result.stderr ?? "", /packages\/demo\/src\/errors\.generated\.ts/);
    assert.equal(readFileSync(file, "utf8"), mutated);
  });
});

const readmeFile = "packages/kit/README.md";

function readmeFixture(dir) {
  const folder = path.join(dir, "packages/kit");
  mkdirSync(folder, { recursive: true });
  cpSync(
    path.join(repo, "packages/kit/public-api.snap.json"),
    path.join(folder, "public-api.snap.json"),
  );
  const text = readFileSync(path.join(repo, readmeFile), "utf8");
  const stale = text.replace(
    "Values: `GWEN_CONTEXT_BOUNDARIES`",
    "Values: `GWEN_CONTEXT_BOUNDARIES`, `Gone`",
  );
  assert.notEqual(stale, text);
  writeFileSync(path.join(dir, readmeFile), stale);
  return { text, stale };
}

test("check names the README when its region is stale", () => {
  withTemp("generated-readme-check-", (dir) => {
    const { stale } = readmeFixture(dir);
    const result = run(["--check", "--only", "readme", "--root", dir]);
    assert.equal(result.status, 1);
    assert.match(result.stderr ?? "", /packages\/kit\/README\.md/);
    assert.match(result.stderr ?? "", /node scripts\/readme-exports\.mjs --write/);
    assert.equal(readFileSync(path.join(dir, readmeFile), "utf8"), stale);
  });
});

test("write rewrites a stale README region and keeps the hand text", () => {
  withTemp("generated-readme-write-", (dir) => {
    const { text, stale } = readmeFixture(dir);
    const file = path.join(dir, readmeFile);
    const hand = "A hand sentence outside every mark.";
    writeFileSync(file, `${hand}\n\n${stale}`);
    const result = run(["--write", "--only", "readme", "--root", dir]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(file, "utf8"), `${hand}\n\n${text}`);
    const checked = run(["--check", "--only", "readme", "--root", dir]);
    assert.equal(checked.status, 0, checked.stderr);
  });
});

test("plain check names the README when its region is stale", needsTypescript, () => {
  withTemp("generated-readme-plain-", (dir) => {
    copyInputs(dir);
    const file = path.join(dir, readmeFile);
    const text = readFileSync(file, "utf8");
    const stale = text.replace(
      "Values: `GWEN_CONTEXT_BOUNDARIES`",
      "Values: `GWEN_CONTEXT_BOUNDARIES`, `Gone`",
    );
    assert.notEqual(stale, text);
    writeFileSync(file, stale);
    const result = run(["--check", "--root", dir]);
    assert.equal(result.status, 1);
    assert.match(result.stderr ?? "", /packages\/kit\/README\.md/);
    assert.match(result.stderr ?? "", /node scripts\/readme-exports\.mjs --write/);
    assert.equal(readFileSync(file, "utf8"), stale);
  });
});

function ignored(patterns, file) {
  return patterns.some((pattern) => {
    const source = pattern
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*\*/g, "\0")
      .replace(/\*/g, "[^/]*")
      .replace(/\0/g, ".*");
    return new RegExp(`^${source}$`).test(file);
  });
}

test("the formatter ignores the emitted core codes file", () => {
  const config = JSON.parse(readFileSync(path.join(repo, ".oxfmtrc.json"), "utf8"));
  assert.equal(ignored(config.ignorePatterns, "packages/schema/src/core-codes.generated.ts"), true);
  assert.equal(ignored(config.ignorePatterns, "packages/core/src/errors.generated.ts"), true);
  assert.equal(ignored(config.ignorePatterns, "packages/schema/src/plugin.ts"), false);
});

const VARIANT_FILE = "packages/vite/src/core-variant.generated.ts";
const variantFixture = (names) =>
  `${JSON.stringify(
    {
      toolchain: { rust: "1.0.0-fixture", wasmPack: "0.0.1-fixture" },
      builds: [
        ...names.map((name) => ({ name, outDir: `packages/core/wasm/${name}`, factory: true })),
        { name: "build-tools", outDir: "packages/core/wasm/build-tools", factory: false },
      ],
    },
    null,
    2,
  )}\n`;
const variantText = (names) =>
  [
    "// @generated",
    "// Generated by scripts/core-variant.mjs from wasm-size.json. Do not edit.",
    `export const CORE_VARIANTS = [${names.map((name) => JSON.stringify(name)).join(", ")}] as const;`,
    "",
    "export type CoreVariant = (typeof CORE_VARIANTS)[number];",
    "",
  ].join("\n");

test("core variant file lists the factory rows", () => {
  withTemp("generated-variant-", (dir) => {
    writeFileSync(path.join(dir, "wasm-size.json"), variantFixture(["alpha", "beta"]));
    const written = run(["--root", dir, "--only", "variants", "--write"]);
    assert.equal(written.status, 0, written.stderr);
    assert.equal(
      readFileSync(path.join(dir, VARIANT_FILE), "utf8"),
      variantText(["alpha", "beta"]),
    );
  });
  const real = path.join(repo, VARIANT_FILE);
  assert.equal(
    existsSync(real) ? readFileSync(real, "utf8") : "",
    variantText(["light", "physics2d", "physics3d"]),
  );
});

test("check exits 1 when a factory row is added", () => {
  withTemp("generated-variant-row-", (dir) => {
    writeFileSync(path.join(dir, "wasm-size.json"), variantFixture(["alpha"]));
    const written = run(["--root", dir, "--only", "variants", "--write"]);
    assert.equal(written.status, 0, written.stderr);
    const kept = readFileSync(path.join(dir, VARIANT_FILE), "utf8");
    assert.equal(run(["--root", dir, "--only", "variants", "--check"]).status, 0);
    writeFileSync(path.join(dir, "wasm-size.json"), variantFixture(["alpha", "beta"]));
    const result = run(["--root", dir, "--only", "variants", "--check"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr ?? "", /core-variant\.generated\.ts/);
    assert.match(result.stderr ?? "", /node scripts\/generated-files\.mjs --write/);
    assert.equal(readFileSync(path.join(dir, VARIANT_FILE), "utf8"), kept);
  });
});
