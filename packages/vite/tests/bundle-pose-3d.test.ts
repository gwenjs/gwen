// Production builds of the fixture `pose-3d`, a pooled prefab with an `init`, on a light and on a
// physics2d engine. It reads the built `dist` of `@gwenjs/core`.

import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, expect, it } from "vitest";
import { build } from "./isolated-server.js";
import { gwen } from "../src/index.js";

const fixture = fileURLToPath(new URL("./fixtures/pose-3d/", import.meta.url));
const tmp = mkdtempSync(path.join(tmpdir(), "gwen-pose-3d-"));

/** The ops of `bundle-size.test.ts`, "physics2d dist has no 3D transform op". */
const OPS_3D = [
  "transform3dAdd",
  "transform3dReadWorld",
  "transform3dSetPosition",
  "transform3dSetRotation",
  "transform3dSetScale",
  "transform3dMarkTeleport",
  "Transform3D",
] as const;

afterAll(() => rmSync(tmp, { recursive: true, force: true }));

/** Every `.js` chunk of the production build of one variant, joined. */
async function buildOf(variant: "light" | "physics2d"): Promise<string> {
  const out = path.join(tmp, variant);
  await build({
    root: path.join(fixture, variant),
    configFile: false,
    plugins: gwen(),
    logLevel: "silent",
    mode: "production",
    build: { outDir: out, emptyOutDir: true, minify: true },
  });
  return readdirSync(out, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".js"))
    .map((file) => readFileSync(path.join(out, file), "utf8"))
    .join("\n");
}

it("a pooled prefab init ships 3D ops on light only", async () => {
  const light = await buildOf("light");
  const flat = await buildOf("physics2d");
  const found = (text: string, markers: readonly string[]): string[] =>
    markers.filter((marker) => text.includes(marker));
  // Positive controls: the pooled actor is in both builds, and its 2D writer in the physics2d one.
  expect(found(light, ["pose-3d-bullet", "transform3dAdd"])).toEqual([
    "pose-3d-bullet",
    "transform3dAdd",
  ]);
  expect(found(flat, ["pose-3d-bullet", "addEntityTransform"])).toEqual([
    "pose-3d-bullet",
    "addEntityTransform",
  ]);
  expect(found(flat, OPS_3D)).toEqual([]);
});
