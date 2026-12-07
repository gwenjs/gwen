import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { stampVersion } from "./stack/version.mjs";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const rangesFile = join(repoRoot, "packages/schema/src/framework-ranges.generated.ts");
const overlayDir = join(repoRoot, ".github/selftest/one-copy/overlay");
const oldListing = join(repoRoot, ".github/selftest/one-copy/listing-5c187f0e2.txt");
const currentListing = join(repoRoot, ".github/selftest/one-copy/listing-current.txt");
const sha = "722327c";
const earlier = stampVersion(sha, new Date("2026-12-07T22:00:00Z"));
const later = stampVersion(sha, new Date("2026-12-07T22:00:01Z"));
const required = [
  "@gwenjs/vite",
  "@gwenjs/physics2d",
  "@gwenjs/app",
  "@gwenjs/core",
  "@gwenjs/kit",
  "@gwenjs/schema",
];
const stackPackSha256 = "471f927e69ac714f4cb4d60de9a900b348d4e8e7575b424f3f9f156c005fab72";

/**
 * @param {() => void} fn
 * @returns {string}
 */
function messageOf(fn) {
  try {
    fn();
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : "";
  }
}

async function load() {
  try {
    return await import("./stack/one-copy.mjs");
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? error.code : "";
    if (code !== "ERR_MODULE_NOT_FOUND") throw error;
    return {
      countCopies() {
        return [];
      },
      assertOneCopy() {},
      assertPnpmMajor() {},
      fixtureManifest() {
        return {};
      },
      restampStack() {},
      applyOverlay() {},
    };
  }
}

/**
 * @param {string} source
 * @returns {string[]}
 */
function frameworkNames(source) {
  /** @type {string[]} */
  const names = [];
  for (const match of source.matchAll(/"(@gwenjs\/[^"]+)"/g)) {
    if (match[1] !== "@gwenjs/math") names.push(match[1]);
  }
  return names;
}

/**
 * @param {string} projectDir
 * @param {string} listing
 */
function materialise(projectDir, listing) {
  const root = join(projectDir, "node_modules", ".pnpm");
  mkdirSync(root, { recursive: true });
  for (const name of listing.split("\n")) {
    if (name) mkdirSync(join(root, name));
  }
}

/**
 * @param {string} yaml
 * @param {string} id
 * @returns {string}
 */
function jobBlock(yaml, id) {
  const lines = yaml.split(/\r?\n/);
  const start = lines.indexOf(`  ${id}:`);
  if (start === -1) return "";
  let end = start + 1;
  while (
    end < lines.length &&
    !/^ {2}[A-Za-z0-9_-]+:\s*$/.test(lines[end] ?? "") &&
    !/^\S/.test(lines[end] ?? "")
  ) {
    end += 1;
  }
  return lines.slice(start, end).join("\n");
}

/**
 * @param {string} tarballDir
 * @param {string} file
 * @param {Record<string, unknown>} pkg
 */
function writeTarball(tarballDir, file, pkg) {
  const dir = mkdtempSync(join(tmpdir(), "gwen-onecopy-tar-"));
  try {
    mkdirSync(join(dir, "package"));
    writeFileSync(join(dir, "package", "package.json"), `${JSON.stringify(pkg)}\n`);
    const result = spawnSync("tar", ["-czf", join(tarballDir, file), "-C", dir, "package"], {
      encoding: "utf8",
    });
    if (result.status !== 0) throw new Error(result.stderr || "tar failed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * @param {string} tarball
 * @returns {Record<string, unknown>}
 */
function readTarball(tarball) {
  const dir = mkdtempSync(join(tmpdir(), "gwen-onecopy-tar-"));
  try {
    const result = spawnSync("tar", ["-xzf", tarball, "-C", dir], { encoding: "utf8" });
    if (result.status !== 0) throw new Error(result.stderr || "tar failed");
    return JSON.parse(readFileSync(join(dir, "package", "package.json"), "utf8"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * @param {string} dir
 * @param {{ name: string, file: string, pkg: Record<string, unknown> }[]} packages
 * @param {string} version
 */
function writeStack(dir, packages, version) {
  const tarballDir = join(dir, "tarballs");
  mkdirSync(tarballDir, { recursive: true });
  for (const pkg of packages) writeTarball(tarballDir, pkg.file, pkg.pkg);
  writeFileSync(
    join(dir, "stack-manifest.json"),
    `${JSON.stringify({ version, sha, packages: packages.map(({ name, file }) => ({ name, file })) }, null, 2)}\n`,
  );
}

test("counts one copy of each installed package", async () => {
  const { countCopies } = await load();
  const dir = mkdtempSync(join(tmpdir(), "gwen-onecopy-"));
  try {
    materialise(dir, "@gwenjs+vite@1.0.0\n@gwenjs+physics2d@2.0.0\n");
    const counts = countCopies(dir, ["@gwenjs/vite", "@gwenjs/physics2d", "@gwenjs/math"]);
    const vite = counts.find((row) => row.name === "@gwenjs/vite");
    const physics = counts.find((row) => row.name === "@gwenjs/physics2d");
    assertCopy(vite, 1);
    assertCopy(physics, 1);
    assert.equal(
      counts.find((row) => row.name === "@gwenjs/math"),
      undefined,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("names the package present twice", async () => {
  const { countCopies, assertOneCopy } = await load();
  const dir = mkdtempSync(join(tmpdir(), "gwen-onecopy-"));
  try {
    materialise(dir, "@gwenjs+core@1.0.0\n@gwenjs+core@2.0.0\n");
    const counts = countCopies(dir, ["@gwenjs/core"]);
    assertCopy(
      counts.find((row) => row.name === "@gwenjs/core"),
      2,
    );
    assert.equal(
      messageOf(() => assertOneCopy(counts)),
      "ONECOPY:DUPLICATE @gwenjs/core",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("one version under two peer suffixes is two copies", async () => {
  const { countCopies, assertOneCopy } = await load();
  const dir = mkdtempSync(join(tmpdir(), "gwen-onecopy-"));
  try {
    materialise(
      dir,
      "@gwenjs+kit@1.0.0(peer@1.0.0)\n@gwenjs+kit@1.0.0(peer@2.0.0)\n@gwenjs+schema@1.0.0_peer@1\n@gwenjs+schema@1.0.0_peer@2\n",
    );
    const counts = countCopies(dir, ["@gwenjs/kit", "@gwenjs/schema"]);
    assertCopy(
      counts.find((row) => row.name === "@gwenjs/kit"),
      2,
    );
    assertCopy(
      counts.find((row) => row.name === "@gwenjs/schema"),
      2,
    );
    assert.equal(
      messageOf(() => assertOneCopy(counts)),
      "ONECOPY:DUPLICATE @gwenjs/kit",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("fails when no framework package is installed", async () => {
  const { countCopies, assertOneCopy } = await load();
  const dir = mkdtempSync(join(tmpdir(), "gwen-onecopy-"));
  try {
    materialise(dir, "");
    const counts = countCopies(dir, ["@gwenjs/core", "@gwenjs/kit"]);
    assert.equal(counts.length, 0);
    assert.equal(
      messageOf(() => assertOneCopy(counts)),
      "ONECOPY:NONE_INSTALLED",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("old manifests listing gives two copies of core and kit", async () => {
  const { countCopies } = await load();
  const names = frameworkNames(readFileSync(rangesFile, "utf8"));
  const dir = mkdtempSync(join(tmpdir(), "gwen-onecopy-"));
  try {
    materialise(dir, existsSync(oldListing) ? readFileSync(oldListing, "utf8") : "");
    const counts = countCopies(dir, names);
    assertCopy(
      counts.find((row) => row.name === "@gwenjs/core"),
      2,
    );
    assertCopy(
      counts.find((row) => row.name === "@gwenjs/kit"),
      2,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("current manifests listing gives one copy of each", async () => {
  const { countCopies } = await load();
  const names = frameworkNames(readFileSync(rangesFile, "utf8"));
  assert.equal(names.includes("@gwenjs/math"), false);
  assert.equal(names.includes("@gwenjs/core"), true);
  const dir = mkdtempSync(join(tmpdir(), "gwen-onecopy-"));
  try {
    materialise(dir, existsSync(currentListing) ? readFileSync(currentListing, "utf8") : "");
    const counts = countCopies(dir, names);
    for (const name of required)
      assertCopy(
        counts.find((row) => row.name === name),
        1,
      );
    for (const row of counts) assert.equal(row.copies, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("fixture pins vite earlier and physics2d later", async () => {
  const { fixtureManifest } = await load();
  const manifest = fixtureManifest({ earlier, later });
  const dependencies = manifest.dependencies ?? {};
  assert.equal(dependencies["@gwenjs/vite"], earlier);
  assert.equal(dependencies["@gwenjs/physics2d"], later);
  assert.equal(manifest.packageManager, "pnpm@10.33.0");
});

test("missing or equal stamps are refused", async () => {
  const { fixtureManifest } = await load();
  assert.equal(
    messageOf(() => fixtureManifest({})),
    "ONECOPY:NEEDS_TWO_STAMPS",
  );
  assert.equal(
    messageOf(() => fixtureManifest({ earlier })),
    "ONECOPY:NEEDS_TWO_STAMPS",
  );
  assert.equal(
    messageOf(() => fixtureManifest({ later })),
    "ONECOPY:NEEDS_TWO_STAMPS",
  );
  assert.equal(
    messageOf(() => fixtureManifest({ earlier, later: earlier })),
    "ONECOPY:NEEDS_TWO_STAMPS",
  );
});

test("a later stamp before the earlier one is refused", async () => {
  const { fixtureManifest } = await load();
  assert.equal(
    messageOf(() => fixtureManifest({ earlier: later, later: earlier })),
    "ONECOPY:STAMP_ORDER",
  );
});

test("restamp moves every range to the second stamp", async () => {
  const { restampStack } = await load();
  const dir = mkdtempSync(join(tmpdir(), "gwen-onecopy-"));
  try {
    writeStack(
      dir,
      [
        {
          name: "@gwenjs/vite",
          file: "vite.tgz",
          pkg: {
            name: "@gwenjs/vite",
            version: earlier,
            dependencies: { "@gwenjs/app": `^${earlier}` },
          },
        },
        {
          name: "@gwenjs/physics2d",
          file: "physics2d.tgz",
          pkg: {
            name: "@gwenjs/physics2d",
            version: earlier,
            dependencies: { "@gwenjs/core": earlier },
          },
        },
        {
          name: "@gwenjs/core",
          file: "core.tgz",
          pkg: {
            name: "@gwenjs/core",
            version: earlier,
            dependencies: { "@gwenjs/schema": `^${earlier}` },
          },
        },
      ],
      earlier,
    );
    restampStack({ dir, from: earlier, to: later });
    for (const file of ["vite.tgz", "physics2d.tgz", "core.tgz"]) {
      const text = JSON.stringify(readTarball(join(dir, "tarballs", file)));
      assert.equal(text.includes(earlier), false);
      assert.equal(text.includes(later), true);
    }
    const core = readTarball(join(dir, "tarballs", "core.tgz"));
    assert.equal(core.version, later);
    assert.equal(core.dependencies["@gwenjs/schema"], `^${later}`);
    const physics = readTarball(join(dir, "tarballs", "physics2d.tgz"));
    assert.equal(physics.dependencies["@gwenjs/core"], later);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("one-copy job needs stack-pack and is in ci-status", () => {
  const yaml = readFileSync(join(repoRoot, ".github/workflows/ci.yml"), "utf8");
  const job = jobBlock(yaml, "one-copy");
  assert.equal(job.includes("name: One copy install"), true);
  assert.match(job, /needs: \[changes, stack-pack\]/);
  assert.match(job, /if: needs\.changes\.outputs\.stack == 'true'/);
  const status = jobBlock(yaml, "ci-status");
  assert.equal(status.includes("one-copy"), true);
  assert.match(status, /needs\['one-copy'\]\.result/);
  const pack = jobBlock(yaml, "stack-pack");
  assert.equal(createHash("sha256").update(pack).digest("hex"), stackPackSha256);
});

test("a pnpm major other than 10 is refused", async () => {
  const { assertPnpmMajor } = await load();
  for (const version of ["12.4.1", "9.15.0", "11.0.0"]) {
    const message = messageOf(() => assertPnpmMajor(version));
    assert.equal(message, `ONECOPY:PNPM_MAJOR ${version}`);
  }
  assert.equal(
    messageOf(() => assertPnpmMajor("10.33.0")),
    "",
  );
});

test("a missing required package is refused", async () => {
  const { assertOneCopy } = await load();
  const message = messageOf(() =>
    assertOneCopy([{ name: "@gwenjs/vite", copies: 1 }], ["@gwenjs/vite", "@gwenjs/core"]),
  );
  assert.equal(message, "ONECOPY:MISSING @gwenjs/core");
});

test("overlay swaps the old manifests and stamps their ranges", async () => {
  const { applyOverlay } = await load();
  const dir = mkdtempSync(join(tmpdir(), "gwen-onecopy-"));
  try {
    writeStack(
      dir,
      [
        {
          name: "@gwenjs/vite",
          file: "vite.tgz",
          pkg: {
            name: "@gwenjs/vite",
            version: "0.0.0",
            dependencies: { "@gwenjs/app": "workspace:*" },
          },
        },
        {
          name: "@gwenjs/physics2d",
          file: "physics2d.tgz",
          pkg: {
            name: "@gwenjs/physics2d",
            version: "0.0.0",
            dependencies: { "@gwenjs/core": "workspace:^" },
          },
        },
      ],
      earlier,
    );
    applyOverlay({ stackDir: dir, overlayDir, version: earlier });
    const vite = readTarball(join(dir, "tarballs", "vite.tgz"));
    const physics = readTarball(join(dir, "tarballs", "physics2d.tgz"));
    assert.equal(vite.dependencies["@gwenjs/app"], earlier);
    assert.equal(physics.dependencies["@gwenjs/core"], `^${earlier}`);
    assert.equal(JSON.stringify(vite).includes("workspace:"), false);
    assert.equal(JSON.stringify(physics).includes("workspace:"), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * @param {{ name: string, copies: number } | undefined} row
 * @param {number} copies
 */
function assertCopy(row, copies) {
  assert.equal(row?.copies, copies);
}
