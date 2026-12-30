/** @file A game that adds no camera adjuster ships no registry: a `vite build` of the sources. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { build } from "vite";
import { describe, expect, it } from "vitest";
import config from "../vitest.config.ts";

/** A part of the message of the extension registry of `@gwenjs/kit`: a minifier keeps it. */
const MARKER = "in extension registry";

/** A property that only the code of `adjust.ts` for pictures writes: a minifier keeps it. */
const REPLAY_MARKER = "adjustedState";

/** The minified build of a game made of `lines`, with every `@gwenjs/*` source in it. */
async function bundle(root: string, lines: readonly string[]): Promise<string> {
  const entry = path.join(root, "game.js");
  writeFileSync(entry, lines.join("\n"));
  const result = await build({
    configFile: false,
    root,
    logLevel: "silent",
    resolve: { alias: config.resolve?.alias ?? [] },
    define: { __GWEN_DEV__: "false" },
    build: { write: false, minify: true, lib: { entry, formats: ["es"], fileName: "game" } },
  });
  return (Array.isArray(result) ? result : [result])
    .flatMap((output) => ("output" in output ? output.output : []))
    .map((chunk) => (chunk.type === "chunk" ? chunk.code : ""))
    .join("\n");
}

describe("addCameraAdjuster in a bundle", () => {
  it("registry only if used", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "gwen-adjust-bundle-"));
    // A namespace import: a name that the package does not give is not a build error.
    const from = 'import * as camera from "@gwenjs/camera-core";';
    try {
      const used = await bundle(root, [from, "console.log(camera.addCameraAdjuster);"]);
      const unused = await bundle(root, [from, "console.log(camera.CameraSystem);"]);
      expect({ used: used.includes(MARKER), unused: unused.includes(MARKER) }).toEqual({
        used: true,
        unused: false,
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);

  it("replay only if used", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "gwen-adjust-bundle-"));
    const from = 'import * as camera from "@gwenjs/camera-core";';
    try {
      const used = await bundle(root, [from, "console.log(camera.addCameraAdjuster);"]);
      const unused = await bundle(root, [from, "console.log(camera.CameraSystem);"]);
      expect({
        used: used.includes(REPLAY_MARKER),
        unused: unused.includes(REPLAY_MARKER),
      }).toEqual({ used: true, unused: false });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});
