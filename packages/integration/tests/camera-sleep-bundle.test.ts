/**
 * @file The warning `CAMERA:NO_ACTIVE_CAMERA` of `CameraSystem` is dev text. A `vite build()` of the
 * fixture `camera-no-active` (it installs `CameraCorePlugin` and calls `useCamera`) reads the
 * package sources, with `__GWEN_DEV__` true and then false.
 */
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { describe, expect, it } from "vitest";
import { gwenSourceAliases } from "../../../vitest.aliases.ts";

const fixture = fileURLToPath(new URL("./fixtures/camera-no-active", import.meta.url));

/** The code of the warning. A minifier keeps a string literal. */
const MARKER = "NO_ACTIVE_CAMERA";

/** The minified code of a build of the fixture. */
async function buildCamera(dev: boolean): Promise<string> {
  const result = await build({
    root: fixture,
    configFile: false,
    logLevel: "silent",
    mode: "production",
    resolve: { alias: gwenSourceAliases() },
    define: { __GWEN_DEV__: String(dev) },
    build: {
      write: false,
      minify: true,
      lib: { entry: path.join(fixture, "src/main.ts"), formats: ["es"], fileName: "out" },
    },
  });
  return (Array.isArray(result) ? result : [result])
    .flatMap((group) => ("output" in group ? group.output : []))
    .flatMap((item) => (item.type === "chunk" ? [item.code] : []))
    .join("\n");
}

describe("camera no-active-camera bundle", () => {
  it("a prod build holds no NO_ACTIVE_CAMERA and a dev build holds it", async () => {
    const prod = await buildCamera(false);
    const dev = await buildCamera(true);

    expect({ prod: prod.includes(MARKER), dev: dev.includes(MARKER) }).toEqual({
      prod: false,
      dev: true,
    });
  });
});
