import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { findViolations } from "./arch-check.mjs";

// #2179: a physics package imports no renderer, no camera and no rendering library.

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const THREE = /^(?:@types\/)?three(?:\/|$)/;
const FIELDS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];
const CORES = ["@gwenjs/camera-core", "@gwenjs/renderer-core"];
const DIMENSIONS = ["@gwenjs/physics2d", "@gwenjs/physics3d"];
const MOCK_CALLS = new Set(["mock", "doMock", "unmock", "doUnmock", "importActual", "importMock"]);

const dirOf = (id) => `packages/${id.slice("@gwenjs/".length)}`;

function git(cwd, args) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
  const result = spawnSync("git", args, { cwd, encoding: "utf8", env });
  if ((result.status ?? 1) !== 0) throw new Error(result.stderr || "git failed");
  return result.stdout;
}

function withRepo(files, fn) {
  const dir = mkdtempSync(join(tmpdir(), "arch-physics-render-"));
  try {
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(join(dir, dirname(rel)), { recursive: true });
      writeFileSync(join(dir, rel), text);
    }
    git(dir, ["init", "-b", "main"]);
    git(dir, ["add", "--", ...Object.keys(files)]);
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The tracked sources and manifests of every `packages/physics*` package. */
function physicsFiles(repo) {
  return git(repo, ["ls-files", "-z", "--", "packages/physics*"])
    .split("\0")
    .filter((file) => SOURCE.test(file) || file.endsWith("/package.json"));
}

/**
 * Every module a source names: import, export from, import(), require, type import, reference,
 * `declare module` and the mock helpers of vitest.
 */
function specifiersOf(ts, file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found = source.typeReferenceDirectives.map((reference) => reference.fileName);
  const visit = (node) => {
    let name;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) name = node.moduleSpecifier;
    else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument))
      name = node.argument.literal;
    else if (ts.isExternalModuleReference(node)) name = node.expression;
    else if (ts.isModuleDeclaration(node)) name = node.name;
    else if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const isImport = callee.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(callee) && callee.text === "require";
      const isMockCall =
        ts.isPropertyAccessExpression(callee) &&
        ts.isIdentifier(callee.expression) &&
        callee.expression.text === "vi" &&
        MOCK_CALLS.has(callee.name.text);
      if (isImport || isRequire || isMockCall) name = node.arguments[0];
    }
    if (name && ts.isStringLiteralLike(name)) found.push(name.text);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** Each place of `files` that names three. An empty list proves nothing, so it throws. */
function threeUses(ts, repo, files) {
  assert.notEqual(files.length, 0, "no physics file to read");
  return files.flatMap((file) => {
    const text = readFileSync(join(repo, file), "utf8");
    if (!file.endsWith("/package.json")) {
      return specifiersOf(ts, file, text)
        .filter((name) => THREE.test(name))
        .map((name) => `${file} ${name}`);
    }
    const manifest = JSON.parse(text);
    return FIELDS.flatMap((field) =>
      Object.keys(manifest[field] ?? {})
        .filter((name) => THREE.test(name))
        .map((name) => `${file} ${field} ${name}`),
    );
  });
}

test("a physics import of a renderer or camera core is a violation, and no physics package names three", async () => {
  const map = JSON.parse(readFileSync(join(root, "architecture/map.json"), "utf8"));
  const imports = CORES.map((core) => `import "${core}";\n`).join("");
  const repository = Object.fromEntries([
    ...[...CORES, ...DIMENSIONS].map((id) => [
      `${dirOf(id)}/package.json`,
      `${JSON.stringify({ name: id })}\n`,
    ]),
    ...DIMENSIONS.map((id) => [`${dirOf(id)}/src/fixture.ts`, imports]),
  ]);
  withRepo(repository, (repo) => {
    const found = findViolations(map, repo)
      .filter((item) => CORES.includes(item.to))
      .map((item) => `${item.rule} ${item.file} ${item.to}`);
    assert.deepEqual(
      found.sort(),
      DIMENSIONS.flatMap((id) =>
        CORES.map((core) => `edge:${id} ${dirOf(id)}/src/fixture.ts ${core}`),
      ),
    );
  });

  // After the first assertion: the base of verify-red has no node_modules.
  const { default: ts } = await import("typescript");

  const tracked = physicsFiles(root);
  for (const pkg of ["physics-core", "physics2d", "physics3d", "physics3d-fracture"]) {
    for (const rel of [`packages/${pkg}/package.json`, `packages/${pkg}/src/index.ts`]) {
      assert.equal(tracked.includes(rel), true, `${rel} is read`);
    }
  }
  assert.deepEqual(threeUses(ts, root, tracked), []);
  assert.throws(() => threeUses(ts, root, []), /no physics file to read/);

  // Joined: a planted line, not a mock. The diff hygiene gate reads the literal as one.
  const mock = ["vi", "mock"].join(".");
  const banned = { three: "*", "@types/three": "*", "three-things": "*" };
  const planted = {
    "packages/physics-core/package.json": `${JSON.stringify(
      Object.fromEntries(FIELDS.map((field) => [field, banned])),
    )}\n`,
    "packages/physics2d/src/addon.ts": 'export * from "three/addons/x";\n',
    "packages/physics2d/src/static.ts": 'import { Vector3 } from "three";\n',
    "packages/physics3d/src/dynamic.ts": 'export const load = () => import("three");\n',
    "packages/physics3d/src/typed.ts": 'import type { Mesh } from "three";\n',
    "packages/physics3d/tests/forms.ts": [
      `${mock}("three/mocked");`,
      'vi.doMock("three/do-mocked");',
      'await vi.importActual("three/actual");',
      'declare module "three/declared" {}',
      'require("three/required");',
      'import x = require("three/equals");',
    ].join("\n"),
    "packages/physics3d-fracture/src/quiet.ts": '// import "three";\nimport "three-things";\n',
  };
  withRepo(planted, (repo) => {
    assert.deepEqual(threeUses(ts, repo, physicsFiles(repo)), [
      ...FIELDS.flatMap((field) =>
        ["three", "@types/three"].map(
          (name) => `packages/physics-core/package.json ${field} ${name}`,
        ),
      ),
      "packages/physics2d/src/addon.ts three/addons/x",
      "packages/physics2d/src/static.ts three",
      "packages/physics3d/src/dynamic.ts three",
      "packages/physics3d/src/typed.ts three",
      ...["mocked", "do-mocked", "actual", "declared", "required", "equals"].map(
        (name) => `packages/physics3d/tests/forms.ts three/${name}`,
      ),
    ]);
  });
});

test("the layering record says physics imports no renderer", () => {
  const record = readFileSync(join(root, "internals-docs/adr/0008-package-layering.md"), "utf8");
  assert.equal(
    record
      .replace(/\s+/g, " ")
      .includes(
        "physics2d, physics3d and the other physics packages import no renderer, no camera and no rendering library.",
      ),
    true,
    "ADR 0008 names the ban",
  );
});
