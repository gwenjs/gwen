#!/usr/bin/env node
// pnpm --version runs in an empty directory, so packageManager cannot switch majors.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { publishTarballs, withRegistry } from "./registry.mjs";
import { cleanGitEnv, stampVersion } from "./version.mjs";
const STAMP = /^1\.0\.0-integration\.(\d{14})\.g([0-9a-fA-F]{7})$/;
const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const SECTIONS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];
const RANGES = fileURLToPath(
  new URL("../../packages/schema/src/framework-ranges.generated.ts", import.meta.url),
);
export const REQUIRED_PACKAGES = [
  "@gwenjs/vite",
  "@gwenjs/physics2d",
  "@gwenjs/app",
  "@gwenjs/core",
  "@gwenjs/kit",
  "@gwenjs/schema",
];
function errorCode(error) {
  return error && typeof error === "object" && "code" in error && typeof error.code === "string"
    ? error.code
    : "";
}
function readDir(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if (errorCode(error) === "ENOENT") return null;
    throw error;
  }
}
export function readFrameworkNames(source) {
  const names = [];
  for (const match of source.matchAll(/"(@gwenjs\/[^"]+)"/g)) {
    if (match[1] && match[1] !== "@gwenjs/math") names.push(match[1]);
  }
  return names;
}
export function countCopies(projectDir, names) {
  const entries = readDir(path.join(projectDir, "node_modules", ".pnpm"));
  if (!entries) return [];
  const dirs = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  const counts = [];
  for (const name of names) {
    const copies = dirs.filter((dir) => dir.startsWith(`${name.split("/").join("+")}@`)).length;
    if (copies >= 1) counts.push({ name, copies });
  }
  return counts;
}
export function assertOneCopy(counts, required = []) {
  const present = counts.filter((row) => row.copies >= 1);
  if (present.length === 0) throw new Error("ONECOPY:NONE_INSTALLED");
  const duplicated = present
    .filter((row) => row.copies !== 1)
    .map((row) => row.name)
    .sort();
  if (duplicated[0]) throw new Error(`ONECOPY:DUPLICATE ${duplicated[0]}`);
  const installed = new Map(present.map((row) => [row.name, row.copies]));
  const missing = required.filter((name) => installed.get(name) !== 1).sort();
  if (missing[0]) throw new Error(`ONECOPY:MISSING ${missing[0]}`);
}
export function assertPnpmMajor(versionString) {
  const version = versionString.trim();
  const match = /^(\d+)\./.exec(version);
  if (Number(match && match[1]) !== 10) throw new Error(`ONECOPY:PNPM_MAJOR ${version}`);
}
function stampParts(version) {
  if (typeof version !== "string") return null;
  const match = STAMP.exec(version);
  if (!match || !match[1] || !match[2]) return null;
  return { time: match[1], sha: match[2].toLowerCase() };
}
export function fixtureManifest({ earlier, later, root = ROOT } = {}) {
  const left = stampParts(earlier);
  const right = stampParts(later);
  if (!left || !right || (left.time === right.time && left.sha === right.sha))
    throw new Error("ONECOPY:NEEDS_TWO_STAMPS");
  const ordered = left.time < right.time || (left.time === right.time && left.sha < right.sha);
  if (!ordered) throw new Error("ONECOPY:STAMP_ORDER");
  const { packageManager } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  return {
    name: "gwen-one-copy-fixture",
    private: true,
    packageManager,
    dependencies: { "@gwenjs/vite": earlier, "@gwenjs/physics2d": later },
  };
}
export function nextStamp(version) {
  const parts = stampParts(version);
  if (!parts) throw new Error(`ONECOPY:STAMP ${version}`);
  const time = parts.time;
  const date = new Date(
    Date.UTC(
      +time.slice(0, 4),
      +time.slice(4, 6) - 1,
      +time.slice(6, 8),
      +time.slice(8, 10),
      +time.slice(10, 12),
      +time.slice(12, 14),
    ),
  );
  date.setUTCSeconds(date.getUTCSeconds() + 1);
  return stampVersion(parts.sha, date);
}
export function stampOverlayManifest(pkg, version) {
  const next = JSON.parse(JSON.stringify(pkg));
  next.version = version;
  const packageName = typeof next.name === "string" ? next.name : "unknown";
  for (const sectionName of SECTIONS) {
    const section = next[sectionName];
    if (!section || typeof section !== "object") continue;
    for (const [name, range] of Object.entries(section)) {
      if (range === "workspace:^") section[name] = `^${version}`;
      else if (range === "workspace:*") section[name] = version;
      else if (typeof range === "string" && range.startsWith("workspace:"))
        throw new Error(`ONECOPY:WORKSPACE ${packageName} ${name} ${range}`);
    }
  }
  return next;
}
function editTarballManifest(tarball, edit) {
  const dir = fs.mkdtempSync(path.join(tmpdir(), "gwen-onecopy-tar-"));
  try {
    const unpacked = spawnSync("tar", ["-xzf", tarball, "-C", dir], { encoding: "utf8" });
    if (unpacked.status !== 0) throw new Error(`ONECOPY:TAR ${(unpacked.stderr || "").trim()}`);
    const file = path.join(dir, "package", "package.json");
    const next = edit(fs.readFileSync(file, "utf8"));
    fs.writeFileSync(file, next.endsWith("\n") ? next : `${next}\n`);
    fs.rmSync(tarball);
    const packed = spawnSync("tar", ["-czf", tarball, "-C", dir, "package"], { encoding: "utf8" });
    if (packed.status !== 0) throw new Error(`ONECOPY:TAR ${(packed.stderr || "").trim()}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
function readManifest(stackDir) {
  return JSON.parse(fs.readFileSync(path.join(stackDir, "stack-manifest.json"), "utf8"));
}
export function applyOverlay({ stackDir, overlayDir, version }) {
  const files = new Map(readManifest(stackDir).packages.map((pkg) => [pkg.name, pkg.file]));
  const entries = readDir(overlayDir);
  if (!entries) throw new Error(`ONECOPY:OVERLAY ${overlayDir}`);
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const source = path.join(overlayDir, entry.name, "package.json");
    if (!fs.existsSync(source)) continue;
    const pkg = JSON.parse(fs.readFileSync(source, "utf8"));
    const file = files.get(pkg.name);
    if (!file) throw new Error(`ONECOPY:OVERLAY ${pkg.name}`);
    const stamped = `${JSON.stringify(stampOverlayManifest(pkg, version), null, 2)}\n`;
    editTarballManifest(path.join(stackDir, "tarballs", file), () => stamped);
  }
}
export function restampStack({ dir, from, to }) {
  const manifestPath = path.join(dir, "stack-manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  for (const pkg of manifest.packages) {
    editTarballManifest(path.join(dir, "tarballs", pkg.file), (text) => text.split(from).join(to));
  }
  manifest.version = to;
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
}
export function frameworkPnpmDirs(projectDir) {
  const entries = readDir(path.join(projectDir, "node_modules", ".pnpm"));
  if (!entries) return [];
  return entries
    .filter((entry) => entry.isDirectory() && entry.name.startsWith("@gwenjs+"))
    .map((entry) => entry.name)
    .sort();
}
export function writeListing(projectDir, file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${frameworkPnpmDirs(projectDir).join("\n")}\n`);
}
function pnpmVersion(cwd) {
  const result = spawnSync("pnpm", ["--version"], { cwd, encoding: "utf8", env: cleanGitEnv() });
  if (result.status !== 0)
    throw new Error(`ONECOPY:PNPM_VERSION ${(result.stderr || result.stdout || "").trim()}`);
  return (result.stdout || "").trim();
}
function installFixture(projectDir, cacheDir) {
  const result = spawnSync(
    "pnpm",
    ["install", "--ignore-workspace", "--ignore-scripts", "--no-frozen-lockfile"],
    {
      cwd: projectDir,
      encoding: "utf8",
      env: { ...cleanGitEnv(), CI: "1", npm_config_cache_dir: cacheDir },
    },
  );
  if (result.status !== 0)
    throw new Error(
      `ONECOPY:INSTALL ${`${result.stderr || ""}${result.stdout || ""}`.trim().slice(-2000)}`,
    );
}
export async function proveOneCopy({ out, overlay, listOut }) {
  const empty = fs.mkdtempSync(path.join(tmpdir(), "gwen-onecopy-pnpm-"));
  try {
    assertPnpmMajor(pnpmVersion(empty));
  } finally {
    fs.rmSync(empty, { recursive: true, force: true });
  }
  const work = fs.mkdtempSync(path.join(tmpdir(), "gwen-onecopy-stack-"));
  try {
    fs.cpSync(out, work, { recursive: true });
    const earlier = readManifest(work).version;
    const later = nextStamp(earlier);
    if (overlay) applyOverlay({ stackDir: work, overlayDir: overlay, version: earlier });
    await withRegistry({}, async ({ url, npmrc, cacheDir }) => {
      const paths = () =>
        readManifest(work).packages.map((pkg) => path.join(work, "tarballs", pkg.file));
      publishTarballs({ url, npmrc, tarballs: paths() });
      restampStack({ dir: work, from: earlier, to: later });
      publishTarballs({ url, npmrc, tarballs: paths() });
      const project = fs.mkdtempSync(path.join(tmpdir(), "gwen-onecopy-project-"));
      try {
        const registry = url.endsWith("/") ? url : `${url}/`;
        fs.writeFileSync(
          path.join(project, "package.json"),
          `${JSON.stringify(fixtureManifest({ earlier, later }), null, 2)}\n`,
        );
        fs.writeFileSync(path.join(project, ".npmrc"), `@gwenjs:registry=${registry}\n`);
        installFixture(project, cacheDir);
        if (listOut) writeListing(project, listOut);
        assertOneCopy(
          countCopies(project, readFrameworkNames(fs.readFileSync(RANGES, "utf8"))),
          REQUIRED_PACKAGES,
        );
      } finally {
        fs.rmSync(project, { recursive: true, force: true });
      }
    });
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
function parseArgs(argv) {
  const parsed = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = argv[index + 1];
    if (next === undefined) throw new Error(`ONECOPY:INVALID_ARG ${arg}`);
    if (arg === "--out") parsed.out = next;
    else if (arg === "--overlay") parsed.overlay = next;
    else if (arg === "--list-out") parsed.listOut = next;
    else throw new Error(`ONECOPY:INVALID_ARG ${arg}`);
    index += 1;
  }
  if (!parsed.out) throw new Error("ONECOPY:INVALID_ARG --out");
  return parsed;
}
// Node gives import.meta.url its real path, and argv[1] may go through a symbolic link.
const script = process.argv[1];
const entry = script && fs.existsSync(script) ? fs.realpathSync(script) : "";
if (entry === fileURLToPath(import.meta.url)) {
  try {
    await proveOneCopy(parseArgs(process.argv.slice(2)));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
