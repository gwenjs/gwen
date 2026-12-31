import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { stampVersion } from "./stack/version.mjs";
import { asUser, cachedPorts, run, verdaccioStandIn } from "./fixtures/stack-mini-registry.mjs";
import {
  applyOverlay,
  assertOneCopy,
  assertPnpmMajor,
  countCopies,
  fixtureManifest,
  readFrameworkNames,
  REQUIRED_PACKAGES,
  restampStack,
} from "./stack/one-copy.mjs";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const oneCopy = join(root, ".github/selftest/one-copy");
const sha = "722327c";
const earlier = stampVersion(sha, new Date("2026-12-07T22:00:00Z"));
const later = stampVersion(sha, new Date("2026-12-07T22:00:01Z"));
const stackPackSha256 = "471f927e69ac714f4cb4d60de9a900b348d4e8e7575b424f3f9f156c005fab72";
function messageOf(fn) {
  try {
    fn();
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : "";
  }
}
function materialise(projectDir, listing) {
  const pnpm = join(projectDir, "node_modules", ".pnpm");
  mkdirSync(pnpm, { recursive: true });
  for (const name of listing.split("\n")) if (name) mkdirSync(join(pnpm, name));
}
function jobBlock(yaml, id) {
  const lines = yaml.split(/\r?\n/);
  const start = lines.indexOf(`  ${id}:`);
  if (start === -1) return "";
  let end = start + 1;
  while (
    end < lines.length &&
    !/^ {2}[A-Za-z0-9_-]+:\s*$/.test(lines[end] ?? "") &&
    !/^\S/.test(lines[end] ?? "")
  )
    end += 1;
  return lines.slice(start, end).join("\n");
}
function withDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), "gwen-onecopy-"));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
function runTar(args) {
  const result = spawnSync("tar", args, { encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr || "tar failed");
  return result;
}
function writeTarball(tarballDir, file, pkg) {
  const dir = mkdtempSync(join(tmpdir(), "gwen-onecopy-tar-"));
  try {
    mkdirSync(join(dir, "package"));
    writeFileSync(join(dir, "package", "package.json"), `${JSON.stringify(pkg)}\n`);
    runTar(["-czf", join(tarballDir, file), "-C", dir, "package"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
function readTarball(tarball) {
  const dir = mkdtempSync(join(tmpdir(), "gwen-onecopy-tar-"));
  try {
    runTar(["-xzf", tarball, "-C", dir]);
    return JSON.parse(readFileSync(join(dir, "package", "package.json"), "utf8"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
function entry(name, deps, version = earlier) {
  const file = `${name.slice("@gwenjs/".length)}.tgz`;
  return { name, file, pkg: { name, version, dependencies: deps } };
}
function writeStack(dir, packages, version) {
  const tarballDir = join(dir, "tarballs");
  mkdirSync(tarballDir, { recursive: true });
  for (const item of packages) writeTarball(tarballDir, item.file, item.pkg);
  const manifest = { version, sha, packages: packages.map(({ name, file }) => ({ name, file })) };
  writeFileSync(join(dir, "stack-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
}
function copies(counts, name) {
  return counts.find((row) => row.name === name)?.copies;
}
function listed(file) {
  return existsSync(file) ? readFileSync(file, "utf8") : "";
}
test("counts one copy of each installed package", () => {
  withDir((dir) => {
    materialise(dir, "@gwenjs+vite@1.0.0\n@gwenjs+physics2d@2.0.0\n");
    const counts = countCopies(dir, ["@gwenjs/vite", "@gwenjs/physics2d", "@gwenjs/math"]);
    assert.equal(copies(counts, "@gwenjs/vite"), 1);
    assert.equal(copies(counts, "@gwenjs/physics2d"), 1);
    assert.equal(copies(counts, "@gwenjs/math"), undefined);
  });
});
test("names the package present twice", () => {
  withDir((dir) => {
    materialise(dir, "@gwenjs+core@1.0.0\n@gwenjs+core@2.0.0\n");
    const counts = countCopies(dir, ["@gwenjs/core"]);
    assert.equal(copies(counts, "@gwenjs/core"), 2);
    assert.equal(
      messageOf(() => assertOneCopy(counts)),
      "ONECOPY:DUPLICATE @gwenjs/core",
    );
  });
});
test("one version under two peer suffixes is two copies", () => {
  withDir((dir) => {
    materialise(
      dir,
      "@gwenjs+kit@1.0.0(peer@1.0.0)\n@gwenjs+kit@1.0.0(peer@2.0.0)\n@gwenjs+schema@1.0.0_peer@1\n@gwenjs+schema@1.0.0_peer@2\n",
    );
    const counts = countCopies(dir, ["@gwenjs/kit", "@gwenjs/schema"]);
    assert.equal(copies(counts, "@gwenjs/kit"), 2);
    assert.equal(copies(counts, "@gwenjs/schema"), 2);
    assert.equal(
      messageOf(() => assertOneCopy(counts)),
      "ONECOPY:DUPLICATE @gwenjs/kit",
    );
  });
});
test("fails when no framework package is installed", () => {
  withDir((dir) => {
    materialise(dir, "");
    const counts = countCopies(dir, ["@gwenjs/core", "@gwenjs/kit"]);
    assert.equal(counts.length, 0);
    assert.equal(
      messageOf(() => assertOneCopy(counts)),
      "ONECOPY:NONE_INSTALLED",
    );
  });
});
test("old manifests listing gives two copies of core and kit", () => {
  const names = readFrameworkNames(
    readFileSync(join(root, "packages/schema/src/framework-ranges.generated.ts"), "utf8"),
  );
  withDir((dir) => {
    materialise(dir, listed(join(oneCopy, "listing-5c187f0e2.txt")));
    const counts = countCopies(dir, names);
    assert.equal(copies(counts, "@gwenjs/core"), 2);
    assert.equal(copies(counts, "@gwenjs/kit"), 2);
  });
});
test("current manifests listing gives one copy of each", () => {
  const names = readFrameworkNames(
    readFileSync(join(root, "packages/schema/src/framework-ranges.generated.ts"), "utf8"),
  );
  assert.equal(names.includes("@gwenjs/math"), false);
  assert.equal(names.includes("@gwenjs/core"), true);
  withDir((dir) => {
    materialise(dir, listed(join(oneCopy, "listing-current.txt")));
    const counts = countCopies(dir, names);
    for (const name of REQUIRED_PACKAGES) assert.equal(copies(counts, name), 1);
    for (const row of counts) assert.equal(row.copies, 1);
  });
});
test("fixture pins vite earlier and physics2d later", () => {
  const manifest = fixtureManifest({ earlier, later });
  const dependencies = manifest.dependencies ?? {};
  assert.equal(dependencies["@gwenjs/vite"], earlier);
  assert.equal(dependencies["@gwenjs/physics2d"], later);
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.equal(manifest.packageManager, pkg.packageManager);
});
test("fixture takes packageManager from the given root", () => {
  withDir((dir) => {
    writeFileSync(join(dir, "package.json"), JSON.stringify({ packageManager: "pnpm@9.9.9" }));
    const manifest = fixtureManifest({ earlier, later, root: dir });
    assert.equal(manifest.packageManager, "pnpm@9.9.9");
  });
});
test("missing or equal stamps are refused", () => {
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
test("a later stamp before the earlier one is refused", () => {
  assert.equal(
    messageOf(() => fixtureManifest({ earlier: later, later: earlier })),
    "ONECOPY:STAMP_ORDER",
  );
});
test("restamp moves every range to the second stamp", () => {
  withDir((dir) => {
    writeStack(
      dir,
      [
        entry("@gwenjs/vite", { "@gwenjs/app": `^${earlier}` }),
        entry("@gwenjs/physics2d", { "@gwenjs/core": earlier }),
        entry("@gwenjs/core", { "@gwenjs/schema": `^${earlier}` }),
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
  });
});
test("one-copy job needs stack-pack and is in ci-status", () => {
  const yaml = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
  const job = jobBlock(yaml, "one-copy");
  assert.equal(job.includes("name: One copy install"), true);
  assert.match(job, /needs: \[changes, stack-pack\]/);
  assert.match(job, /if: needs\.changes\.outputs\.stack == 'true'/);
  const status = jobBlock(yaml, "ci-status");
  assert.equal(status.includes("one-copy"), true);
  assert.match(status, /needs\['one-copy'\]\.result/);
  assert.equal(
    createHash("sha256").update(jobBlock(yaml, "stack-pack")).digest("hex"),
    stackPackSha256,
  );
});
test("a pnpm major other than 10 is refused", () => {
  for (const version of ["12.4.1", "9.15.0", "11.0.0"]) {
    assert.equal(
      messageOf(() => assertPnpmMajor(version)),
      `ONECOPY:PNPM_MAJOR ${version}`,
    );
  }
  assert.equal(
    messageOf(() => assertPnpmMajor("10.33.0")),
    "",
  );
});
test("a missing required package is refused", () => {
  const counts = [{ name: "@gwenjs/vite", copies: 1 }];
  const message = messageOf(() => assertOneCopy(counts, ["@gwenjs/vite", "@gwenjs/core"]));
  assert.equal(message, "ONECOPY:MISSING @gwenjs/core");
});
test("overlay swaps the old manifests and stamps their ranges", () => {
  withDir((dir) => {
    writeStack(
      dir,
      [
        entry("@gwenjs/vite", { "@gwenjs/app": "workspace:*" }, "0.0.0"),
        entry("@gwenjs/physics2d", { "@gwenjs/core": "workspace:^" }, "0.0.0"),
      ],
      earlier,
    );
    applyOverlay({ stackDir: dir, overlayDir: join(oneCopy, "overlay"), version: earlier });
    const vite = readTarball(join(dir, "tarballs", "vite.tgz"));
    const physics = readTarball(join(dir, "tarballs", "physics2d.tgz"));
    assert.equal(vite.dependencies["@gwenjs/app"], earlier);
    assert.equal(physics.dependencies["@gwenjs/core"], `^${earlier}`);
    assert.equal(JSON.stringify(vite).includes("workspace:"), false);
    assert.equal(JSON.stringify(physics).includes("workspace:"), false);
  });
});
test("the install of the fixture reads the cache of the run", async () => {
  await asUser(async ({ dir, cache }) => {
    const stack = join(dir, "stack");
    const names = ["app", "core", "kit", "schema"];
    const deps = Object.fromEntries(names.map((name) => [`@gwenjs/${name}`, `^${earlier}`]));
    const packages = REQUIRED_PACKAGES.map((name) =>
      entry(name, name === "@gwenjs/vite" ? deps : {}),
    );
    writeStack(stack, packages, earlier);
    const standIn = verdaccioStandIn(dir);
    const args = [join(root, "scripts/stack/one-copy.mjs"), "--out", stack];
    const env = { ...process.env, GWEN_STACK_VERDACCIO: standIn.bin };
    const result = await run(process.execPath, args, { env });
    assert.equal(result.status, 0, result.output);
    const { port } = JSON.parse(readFileSync(standIn.report, "utf8"));
    assert.equal(cachedPorts(cache).includes(port), false, "the user cache holds the run's port");
  });
});
