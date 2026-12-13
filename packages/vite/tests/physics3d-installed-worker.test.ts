/**
 * An app that installed `@gwenjs/physics3d` from npm holds a real copy of the package under its
 * `node_modules`, with only what `files` ships. A production build of that app must emit the BVH
 * worker and its wasm. Both must come out as files of the app build: the packaged worker may not
 * carry the wasm inline (`data:application/wasm`).
 */

import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { build } from "./isolated-server.js";

const packages = fileURLToPath(new URL("../../", import.meta.url));
const physics3d = join(packages, "physics3d");
const bvhWasm = join(physics3d, "wasm", "bvh", "gwen_core_bg.wasm");
const fixture = join(packages, "integration", "tests", "fixtures", "app-physics3d");

const sha = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

/** A string list of the package manifest, `[]` when the field is absent. */
function manifestList(field: string): string[] {
  const manifest: unknown = JSON.parse(readFileSync(join(physics3d, "package.json"), "utf8"));
  const value: unknown =
    typeof manifest === "object" && manifest !== null ? Reflect.get(manifest, field) : undefined;
  if (Array.isArray(value))
    return value.filter((entry): entry is string => typeof entry === "string");
  if (typeof value === "object" && value !== null) return Object.keys(value);
  return [];
}

let base = "";

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "gwen-vite-physics3d-installed-")));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

/** A copy of the fixture app whose `@gwenjs/physics3d` is a real directory under `node_modules`. */
function installApp(): string {
  const app = join(base, "app");
  cpSync(fixture, app, {
    recursive: true,
    filter: (source) => !source.split("/").includes("node_modules"),
  });
  const modules = join(app, "node_modules", "@gwenjs");
  // The app and the package resolve these as an install would: a workspace package is linked
  // (it is not the thing under test), another dependency comes from the package's own install.
  const needed = new Set(["@gwenjs/app", "@gwenjs/core", "@gwenjs/vite"]);
  for (const field of ["dependencies", "peerDependencies"]) {
    for (const name of manifestList(field)) needed.add(name);
  }
  needed.delete("@gwenjs/physics3d");
  for (const name of needed) {
    const target = name.startsWith("@gwenjs/")
      ? join(packages, name.slice("@gwenjs/".length))
      : realpathSync(join(physics3d, "node_modules", name));
    mkdirSync(dirname(join(app, "node_modules", name)), { recursive: true });
    symlinkSync(target, join(app, "node_modules", name), "dir");
  }
  const installed = join(modules, "physics3d");
  mkdirSync(installed, { recursive: true });
  for (const entry of ["package.json", ...manifestList("files")]) {
    if (existsSync(join(physics3d, entry))) {
      cpSync(join(physics3d, entry), join(installed, entry), { recursive: true });
    }
  }
  return app;
}

it("an app build with physics3d under node_modules emits the BVH worker and its wasm", async () => {
  const app = installApp();
  expect(existsSync(join(app, "node_modules", "@gwenjs", "physics3d", "wasm"))).toBe(false);
  const result = await build({
    root: app,
    configFile: false,
    mode: "production",
    logLevel: "silent",
    plugins: gwen(),
    build: { write: false, minify: false },
  });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((group) =>
    "output" in group ? group.output : [],
  );
  // Vite emits the worker bundle as an asset of the app build, and its wasm next to it.
  const workers = outputs.filter((item) => /^assets\/bvh-worker-[^/]+\.js$/.test(item.fileName));
  expect(workers.map((item) => item.fileName)).toHaveLength(1);
  const wanted = sha(readFileSync(bvhWasm));
  const wasms = outputs.filter(
    (item) =>
      item.type === "asset" &&
      item.fileName.endsWith(".wasm") &&
      sha(Buffer.from(item.source)) === wanted,
  );
  expect(wasms.map((item) => item.fileName)).toHaveLength(1);
  for (const item of workers) {
    const text = item.type === "chunk" ? item.code : Buffer.from(item.source).toString("utf8");
    expect(text).not.toContain("data:application/wasm");
  }
}, 120_000);
