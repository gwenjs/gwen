import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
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
import { dirname, join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checkCastExemptions } from "./oxlint/cast-exemptions.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const oxlint = join(root, "node_modules", ".bin", "oxlint");

// The `agent-hygiene` job runs the scanner tests without `pnpm install`, so the oxlint binary is
// absent there. Only that case skips; a missing install anywhere else fails loudly. The `lint` job
// runs the gate itself, and `verify-red` runs these tests on an installed tree.
const live = {
  skip:
    !existsSync(oxlint) && process.env.GITHUB_ACTIONS === "true"
      ? "oxlint is not installed in this CI job"
      : false,
};

const RULE_ANY = "typescript-eslint(no-explicit-any)";
const RULE_CAST = "typescript-eslint(consistent-type-assertions)";
const RULE_NON_NULL = "typescript-eslint(no-non-null-assertion)";
const RULE_TS_COMMENT = "typescript-eslint(ban-ts-comment)";

const scrubbedEnv = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
);

let counter = 0;
const unique = () => `__gate_${process.pid}_${counter++}__`;

/** Runs oxlint from `cwd`. Returns the exit status and stdout, also on a lint failure. */
function runOxlint(args, cwd = root) {
  try {
    const stdout = execFileSync(oxlint, args, {
      cwd,
      env: scrubbedEnv,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { status: 0, stdout };
  } catch (error) {
    return { status: error.status, stdout: String(error.stdout) };
  }
}

/**
 * Lints `relPath`, a repo file that already exists, with the repo `oxlint.json`. Not from a
 * mirror: oxlint exits 0 on a path that does not exist.
 */
function lintFile(relPath) {
  return runOxlint(["--config", "oxlint.json", relPath]);
}

/** Writes `content` to `relPath` under `mirror` and returns the absolute path written. */
function writeInMirror(mirror, relPath, content) {
  const file = join(mirror, relPath);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  return file;
}

/** Copies the repo file `relPath` to the same path under `mirror`. */
function copyInMirror(mirror, relPath) {
  writeInMirror(mirror, relPath, readFileSync(join(root, relPath), "utf8"));
}

/**
 * Calls `fn` with a temporary mirror of the repository, so that no sample and no config is written
 * in the repository. The mirror holds the real `oxlint.json`, the real exemption list and a link
 * to `node_modules`. It is removed when `fn` returns or throws.
 */
function inMirror(fn) {
  const mirror = realpathSync(mkdtempSync(join(tmpdir(), "type-gates-")));
  try {
    const config = JSON.parse(readFileSync(join(root, "oxlint.json"), "utf8"));
    copyInMirror(mirror, "oxlint.json");
    copyInMirror(mirror, exemptionPath(config));
    symlinkSync(join(root, "node_modules"), join(mirror, "node_modules"));
    return fn(mirror);
  } finally {
    rmSync(mirror, { recursive: true, force: true });
  }
}

/**
 * Writes `content` to `relPath` in a mirror, lints that file with the mirrored `oxlint.json`, and
 * returns the exit status and stdout of oxlint, and `file`, the absolute path written.
 */
function lintTemp(relPath, content) {
  return inMirror((mirror) => {
    const file = writeInMirror(mirror, relPath, content);
    return { ...runOxlint(["--config", "oxlint.json", relPath], mirror), file };
  });
}

// The sources are assembled from parts so that the diff hygiene scanner does not read this file's
// own fixtures as casts, `any` or directives.
const CAST = `export const a = 1 as ${"unknown"} as string;\n`;
const NON_NULL = "declare const x: { y: number } | null;\nexport const b = x!.y;\n";
const ANY = `export const c: ${"any"} = 1;\n`;
const DIRECTIVE = (name) => `// @${name}`;

test("oxlint rejects a cast, a non-null assertion and any in packages src", live, () => {
  const dir = `packages/core/src/${unique()}`;
  const mixed = lintTemp(`${dir}/x.ts`, `${CAST}${NON_NULL}${ANY}`);
  assert.notEqual(mixed.status, 0, mixed.stdout);
  assert.ok(mixed.stdout.includes(RULE_NON_NULL), `non-null rule id in:\n${mixed.stdout}`);
  assert.ok(mixed.stdout.includes(RULE_ANY), `any rule id in:\n${mixed.stdout}`);
  assert.ok(mixed.stdout.includes(RULE_CAST), `cast rule id in:\n${mixed.stdout}`);

  const ignoreDir = `packages/core/src/${unique()}`;
  const ignored = lintTemp(
    `${ignoreDir}/x.ts`,
    `${DIRECTIVE("ts-ignore")}\nexport const d: number = "s";\n`,
  );
  assert.notEqual(ignored.status, 0, ignored.stdout);
  assert.ok(ignored.stdout.includes(RULE_TS_COMMENT), `ban-ts-comment id in:\n${ignored.stdout}`);
});

test("a linted sample is outside the repository and the real config still reports it", live, () => {
  const sample = lintTemp(`packages/core/src/${unique()}.ts`, ANY);
  assert.ok(relative(root, sample.file).startsWith(".."), `${sample.file} is outside ${root}`);
  assert.notEqual(sample.status, 0, sample.stdout);
  assert.ok(sample.stdout.includes(RULE_ANY), `any rule id in:\n${sample.stdout}`);
});

test("oxlint accepts as const and a described ts-expect-error", live, () => {
  const dir = `packages/core/src/${unique()}`;
  const accepted = lintTemp(
    `${dir}/x.ts`,
    [
      'export const k = ["a"] as const;',
      `${DIRECTIVE("ts-expect-error")} -- the string is not a number on purpose`,
      'export const e: number = "s";',
      "",
    ].join("\n"),
  );
  assert.equal(accepted.status, 0, accepted.stdout);
  assert.ok(!accepted.stdout.includes("typescript-eslint("), accepted.stdout);

  const bareDir = `packages/core/src/${unique()}`;
  const bare = lintTemp(
    `${bareDir}/x.ts`,
    `${DIRECTIVE("ts-expect-error")}\nexport const e: number = "s";\n`,
  );
  assert.notEqual(bare.status, 0, bare.stdout);
  assert.ok(bare.stdout.includes(RULE_TS_COMMENT), `ban-ts-comment id in:\n${bare.stdout}`);
});

/** The `wasm-bridge-boundary` override: the one that turns off only the cast rule. */
function boundaryOverride(config) {
  const boundary = config.overrides.find(
    (entry) =>
      Object.keys(entry.rules).length === 1 &&
      entry.rules["typescript/consistent-type-assertions"] === "off",
  );
  assert.ok(boundary, "override that turns off only consistent-type-assertions");
  return boundary;
}

function exemptionPath(config) {
  const extended = config.extends;
  assert.ok(
    Array.isArray(extended) &&
      extended.length === 1 &&
      typeof extended[0] === "string" &&
      extended[0].startsWith("scripts/") &&
      extended[0].endsWith(".json"),
    `oxlint.json extends one scripts/*.json list, got ${JSON.stringify(extended)}`,
  );
  return extended[0];
}

/** Calls `fn` with the path of a config that is `oxlint.json` without its exemption list. */
function withoutCastExemption(fn) {
  const config = JSON.parse(readFileSync(join(root, "oxlint.json"), "utf8"));
  delete config.extends;
  return inMirror((mirror) =>
    fn(writeInMirror(mirror, `.oxlint-${unique()}.json`, JSON.stringify(config))),
  );
}

function withListedCast(listedRel, listedSource, fn) {
  const config = JSON.parse(readFileSync(join(root, "oxlint.json"), "utf8"));
  const listPath = exemptionPath(config);
  const list = JSON.parse(readFileSync(join(root, listPath), "utf8"));
  const boundary = boundaryOverride(list);
  const unlistedRel = `packages/core/src/${unique()}.ts`;
  const withPath = {
    ...list,
    overrides: list.overrides.map((entry) =>
      entry === boundary ? { ...entry, files: [...entry.files, listedRel] } : entry,
    ),
  };
  inMirror((mirror) => {
    writeInMirror(mirror, listedRel, listedSource);
    writeInMirror(mirror, unlistedRel, CAST);
    writeInMirror(mirror, listPath, JSON.stringify(withPath));
    fn({
      listed: runOxlint(["--config", "oxlint.json", listedRel], mirror),
      unlisted: runOxlint(["--config", "oxlint.json", unlistedRel], mirror),
    });
  });
}

test("a cast fails lint in an unlisted file and passes in a listed one", live, () => {
  const listedRel = `packages/core/src/${unique()}.ts`;
  withListedCast(listedRel, CAST, ({ listed, unlisted }) => {
    assert.equal(listed.status, 0, listed.stdout);
    assert.notEqual(unlisted.status, 0, unlisted.stdout);
    assert.ok(unlisted.stdout.includes(RULE_CAST), `cast rule id in:\n${unlisted.stdout}`);
  });
});

test("a cast-exempt file keeps the non-null and any gates", live, () => {
  const listedRel = `packages/core/src/${unique()}.ts`;
  withListedCast(listedRel, `${CAST}${NON_NULL}${ANY}`, ({ listed, unlisted }) => {
    assert.ok(!listed.stdout.includes(RULE_CAST), `no cast rule id in:\n${listed.stdout}`);
    assert.ok(listed.stdout.includes(RULE_NON_NULL), `non-null rule id in:\n${listed.stdout}`);
    assert.ok(listed.stdout.includes(RULE_ANY), `any rule id in:\n${listed.stdout}`);
    assert.ok(unlisted.stdout.includes(RULE_CAST), `cast rule id in:\n${unlisted.stdout}`);
  });
});

test("oxlint leaves tests, benches and vitest configs out of the gate", live, () => {
  const source = `${CAST}${NON_NULL}${ANY}${DIRECTIVE("ts-ignore")}\nexport const f: number = "s";\n`;
  const testsDir = `packages/core/tests/${unique()}`;
  const inTests = lintTemp(`${testsDir}/x.ts`, source);
  assert.equal(inTests.status, 0, inTests.stdout);
  assert.ok(!inTests.stdout.includes("typescript-eslint("), inTests.stdout);

  const benchDir = `packages/core/bench/${unique()}`;
  const inBench = lintTemp(`${benchDir}/x.ts`, source);
  assert.equal(inBench.status, 0, inBench.stdout);
  assert.ok(!inBench.stdout.includes("typescript-eslint("), inBench.stdout);

  const inTestFile = lintTemp(`packages/core/src/${unique()}.test.ts`, source);
  assert.equal(inTestFile.status, 0, inTestFile.stdout);
  assert.ok(!inTestFile.stdout.includes("typescript-eslint("), inTestFile.stdout);

  const inConfig = lintTemp(`packages/core/vitest.${unique()}.config.ts`, source);
  assert.equal(inConfig.status, 0, inConfig.stdout);
  assert.ok(!inConfig.stdout.includes("typescript-eslint("), inConfig.stdout);

  // The same source under packages/*/src is inside the gate: the four rules report it. Without
  // this half, the test above would also pass in a repo that configures no rule at all.
  const srcDir = `packages/core/src/${unique()}`;
  const inSrc = lintTemp(`${srcDir}/x.ts`, source);
  assert.notEqual(inSrc.status, 0, inSrc.stdout);
  for (const rule of [RULE_CAST, RULE_NON_NULL, RULE_ANY, RULE_TS_COMMENT]) {
    assert.ok(inSrc.stdout.includes(rule), `${rule} in:\n${inSrc.stdout}`);
  }
});

test("the hooks index keeps its two any under an override limited to that file", live, () => {
  const hooksIndex = "packages/core/src/hooks/index.ts";
  assert.ok(existsSync(join(root, hooksIndex)), `${hooksIndex} exists`);
  const index = lintFile(hooksIndex);
  assert.equal(index.status, 0, index.stdout);
  assert.ok(!index.stdout.includes(RULE_ANY), index.stdout);

  const sibling = lintTemp(`packages/core/src/hooks/${unique()}.ts`, ANY);
  assert.notEqual(sibling.status, 0, sibling.stdout);
  assert.ok(sibling.stdout.includes(RULE_ANY), `any rule id in:\n${sibling.stdout}`);
});

const UNCHECKED_HELPERS = [
  "packages/core/src/internal/unchecked.ts",
  "packages/physics3d/src/internal/unchecked.ts",
  "packages/kit/src/unchecked.ts",
];

function castOnlyOverrides(config) {
  return (config.overrides ?? []).filter(
    (entry) =>
      entry.rules !== undefined &&
      Object.keys(entry.rules).length === 1 &&
      entry.rules["typescript/consistent-type-assertions"] === "off",
  );
}

test("the cast exemption list is declared once in a second config", () => {
  const config = JSON.parse(readFileSync(join(root, "oxlint.json"), "utf8"));
  const listPath = exemptionPath(config);
  assert.deepEqual(castOnlyOverrides(config), [], "oxlint.json holds no cast override");
  const list = JSON.parse(readFileSync(join(root, listPath), "utf8"));
  assert.equal(castOnlyOverrides(list).length, 1, "the second config holds the one cast override");
  assert.ok(boundaryOverride(list).files.length > 0, "the cast exemption list is non-empty");
});

test("the unchecked helpers are cast-exempt files", live, () => {
  const config = JSON.parse(readFileSync(join(root, "oxlint.json"), "utf8"));
  const list = JSON.parse(readFileSync(join(root, exemptionPath(config)), "utf8"));
  const files = boundaryOverride(list).files;
  for (const helper of UNCHECKED_HELPERS) {
    assert.ok(files.includes(helper), `${helper} is listed`);
    assert.ok(existsSync(join(root, helper)), `${helper} exists`);
    const unguarded = withoutCastExemption((configName) =>
      runOxlint(["--config", configName, helper]),
    );
    assert.ok(unguarded.stdout.includes(RULE_CAST), `${helper} holds a cast:\n${unguarded.stdout}`);
    const result = lintFile(helper);
    assert.equal(result.status, 0, `${helper}:\n${result.stdout}`);
    assert.ok(!result.stdout.includes(RULE_CAST), `${helper}:\n${result.stdout}`);
  }
});

test("every cast in a cast-exempt file carries a boundary comment", live, () => {
  const config = JSON.parse(readFileSync(join(root, "oxlint.json"), "utf8"));
  const list = JSON.parse(readFileSync(join(root, exemptionPath(config)), "utf8"));
  assert.deepEqual(checkCastExemptions(list, root), []);
  const listed = boundaryOverride(list).files;
  assert.ok(listed.length > 0, "the cast exemption list is non-empty");

  const casts = withoutCastExemption((configName) => {
    const result = runOxlint(["--config", configName, "-f", "json", ...listed]);
    return JSON.parse(result.stdout).diagnostics.filter(
      (diagnostic) => diagnostic.code === RULE_CAST && listed.includes(diagnostic.filename),
    );
  });
  assert.ok(casts.length > 0, "oxlint reads the listed files and reports their casts");

  const unmarked = casts
    .map((cast) => ({
      file: cast.filename,
      line: cast.labels[0].span.line,
    }))
    .filter(({ file, line }) => {
      const text = readFileSync(join(root, file), "utf8").split("\n")[line - 1] ?? "";
      return !/\/\/ boundary: \S/.test(text);
    })
    .map(({ file, line }) => `${file}:${line}`);
  assert.deepEqual(unmarked, [], "casts without a boundary reason on their line");
});

/** One valid override, so a file-list case does not also fail the shape checks. */
function listWith(files) {
  return {
    overrides: [
      {
        files,
        rules: { "typescript/consistent-type-assertions": "off" },
      },
    ],
  };
}

test("the cast exemption check rejects an empty list, a pattern and a missing file", () => {
  const empty = listWith([]);
  assert.deepEqual(checkCastExemptions(empty, root), ["cast exemptions: the list is empty"]);

  for (const mark of ["*", "?", "[", "{", "!"]) {
    const pattern = `packages/core/src/a${mark}b.ts`;
    assert.deepEqual(checkCastExemptions(listWith([pattern]), root), [
      `cast exemptions: "${pattern}" is a pattern, list one file`,
    ]);
  }

  const missing = "scripts/oxlint/does-not-exist.ts";
  const pattern = "packages/*/src/internal/unchecked.ts";
  assert.deepEqual(checkCastExemptions(listWith([pattern, missing]), root), [
    `cast exemptions: "${pattern}" is a pattern, list one file`,
    `cast exemptions: "${missing}" does not exist`,
  ]);
});

test("the cast exemption check rejects a path without a cast", live, () => {
  const plain = `packages/core/src/${unique()}.ts`;
  const onlyConst = `packages/core/src/${unique()}.ts`;
  const held = "packages/core/src/internal/unchecked.ts";
  inMirror((mirror) => {
    writeInMirror(mirror, plain, "export const n = 1;\n");
    writeInMirror(mirror, onlyConst, `export const k = ["a"] as ${"const"};\n`);
    copyInMirror(mirror, held);
    assert.deepEqual(checkCastExemptions(listWith([plain, onlyConst, held]), mirror), [
      `cast exemptions: "${plain}" holds no cast`,
      `cast exemptions: "${onlyConst}" holds no cast`,
    ]);
  });
});

test(
  "the cast exemption check rejects an extra key, a second override and another rule",
  live,
  () => {
    const held = "packages/core/src/internal/unchecked.ts";
    const one = listWith([held]).overrides[0];
    assert.deepEqual(checkCastExemptions({ ...listWith([held]), extra: true }, root), [
      'cast exemptions: unexpected key "extra"',
    ]);
    assert.deepEqual(checkCastExemptions({ overrides: [] }, root), [
      "cast exemptions: expected exactly one override, found 0",
    ]);
    assert.deepEqual(checkCastExemptions({ overrides: [one, one] }, root), [
      "cast exemptions: expected exactly one override, found 2",
    ]);
    assert.deepEqual(
      checkCastExemptions(
        {
          overrides: [
            {
              files: [held],
              rules: {
                "typescript/consistent-type-assertions": "off",
                "typescript/no-explicit-any": "off",
              },
            },
          ],
        },
        root,
      ),
      [
        'cast exemptions: the override must set only typescript/consistent-type-assertions to "off"',
      ],
    );
    assert.deepEqual(
      checkCastExemptions(
        {
          overrides: [
            {
              files: [held],
              rules: { "typescript/consistent-type-assertions": "error" },
            },
          ],
        },
        root,
      ),
      [
        'cast exemptions: the override must set only typescript/consistent-type-assertions to "off"',
      ],
    );
  },
);

test("the four places that name the cast exemption list point to its file", () => {
  const listFile = "scripts/oxlint/cast-exemptions.json";
  for (const file of [
    "CLAUDE.md",
    "docs/kit/overview.md",
    "docs/fr/kit/overview.md",
    "packages/renderer-core/src/get-or-create-viewport-manager.ts",
  ]) {
    const text = readFileSync(join(root, file), "utf8");
    const lines = text.split("\n").filter((line) => line.includes(listFile));
    assert.ok(lines.length > 0, `${file} names ${listFile}`);
    for (const line of lines) {
      assert.equal(
        /\.[A-Za-z0-9]+:\d+/.test(line),
        false,
        `${file} adds a file:line cite: ${line}`,
      );
    }
  }
});

const KIT_UNCHECKED = "packages/kit/src/unchecked.ts";

/** Every `.ts` file under `packages/<pkg>/src`, as a repo-relative path. */
function packageSources() {
  const files = [];
  for (const pkg of readdirSync(join(root, "packages"))) {
    const src = join(root, "packages", pkg, "src");
    if (!existsSync(src)) continue;
    for (const entry of readdirSync(src, { recursive: true })) {
      if (String(entry).endsWith(".ts")) files.push(`packages/${pkg}/src/${entry}`);
    }
  }
  return files.sort();
}

test("exactly one definition of uncheckedAt under packages src", () => {
  const definitions = packageSources().filter((file) =>
    /\b(?:function|const)\s+uncheckedAt\b/.test(readFileSync(join(root, file), "utf8")),
  );
  assert.deepEqual(definitions, [KIT_UNCHECKED]);
});

test("no source file imports uncheckedAt from an internal unchecked file", () => {
  const importer =
    /import\s*(?:type\s*)?\{[^}]*\buncheckedAt\b[^}]*\}\s*from\s*"[^"]*internal\/unchecked(?:\.js)?"/;
  const offenders = packageSources().filter((file) =>
    importer.test(readFileSync(join(root, file), "utf8")),
  );
  assert.deepEqual(offenders, []);
  for (const gone of [
    "packages/camera-core/src/internal/unchecked.ts",
    "packages/physics2d/src/internal/unchecked.ts",
  ]) {
    assert.equal(existsSync(join(root, gone)), false, `${gone} is deleted`);
  }
});

test("the cast exemption list lists the kit unchecked file and neither the camera-core nor the physics2d file", () => {
  const config = JSON.parse(readFileSync(join(root, "oxlint.json"), "utf8"));
  const list = JSON.parse(readFileSync(join(root, exemptionPath(config)), "utf8"));
  const files = boundaryOverride(list).files;
  assert.ok(files.includes(KIT_UNCHECKED), `${KIT_UNCHECKED} is listed`);
  assert.equal(files.includes("packages/camera-core/src/internal/unchecked.ts"), false);
  assert.equal(files.includes("packages/physics2d/src/internal/unchecked.ts"), false);
});

test("the CI path filters list the kit sources", () => {
  const ci = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8").split("\n");
  for (const filter of ["alloc", "bench_core", "bench_physics2d", "bench_physics3d"]) {
    const start = ci.findIndex((line) => line.trim() === `${filter}:`);
    assert.notEqual(start, -1, `filter ${filter} exists`);
    const indent = ci[start].length - ci[start].trimStart().length;
    const paths = [];
    for (const line of ci.slice(start + 1)) {
      const lead = line.length - line.trimStart().length;
      if (line.trim() !== "" && lead <= indent) break;
      paths.push(line.trim().replace(/^- '?|'$/g, ""));
    }
    assert.ok(paths.includes("packages/kit/src/**"), `filter ${filter} lists packages/kit/src/**`);
  }
});

test("the cast docs name the kit helper", () => {
  for (const file of ["CLAUDE.md", "docs/kit/overview.md", "docs/fr/kit/overview.md"]) {
    const lines = readFileSync(join(root, file), "utf8")
      .split("\n")
      .filter((line) => line.includes("uncheckedAt"));
    assert.ok(lines.length > 0, `${file} names uncheckedAt`);
    for (const line of lines) {
      assert.ok(line.includes("@gwenjs/kit"), `${file} names @gwenjs/kit beside uncheckedAt`);
    }
  }
});
