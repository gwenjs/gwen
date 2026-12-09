import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import type { CoreVariant } from "../../src/engine/wasm-bridge-types.js";
import * as entry from "../../src/testing.js";
import { nodeArtefactUrls as gcNodeArtefactUrls } from "../integration-wasm/gc/helpers.js";

const wasmRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../wasm");
const VARIANTS: readonly CoreVariant[] = ["light", "physics2d"];

describe("wasm artefact lookups on the testing entry", () => {
  it("wasmArtifactPath returns an existing absolute path", () => {
    expect(typeof entry.wasmArtifactPath).toBe("function");
    const found = entry.wasmArtifactPath("light", "gwen_core_factory.js");
    expect(path.isAbsolute(found)).toBe(true);
    expect(existsSync(found)).toBe(true);
    expect(found).toBe(path.join(wasmRoot, "light", "gwen_core_factory.js"));
  });

  it("wasmArtifactDir is the variant folder and its parent", () => {
    expect(typeof entry.wasmArtifactDir).toBe("function");
    const file = entry.wasmArtifactPath("light", "gwen_core_factory.js");
    expect(entry.wasmArtifactDir("light")).toBe(path.dirname(file));
    expect(entry.wasmArtifactDir()).toBe(path.dirname(path.dirname(file)));
  });

  it("nodeArtefactUrls gives the file url and the wasm bytes for two variants", () => {
    expect(typeof entry.nodeArtefactUrls).toBe("function");
    for (const variant of VARIANTS) {
      const urls = entry.nodeArtefactUrls(variant);
      expect(urls.jsUrl).toBe(
        pathToFileURL(path.join(wasmRoot, variant, "gwen_core_factory.js")).href,
      );
      const prefix = "data:application/wasm;base64,";
      expect(urls.wasmUrl.startsWith(prefix)).toBe(true);
      const decoded = Buffer.from(urls.wasmUrl.slice(prefix.length), "base64");
      const expected = readFileSync(path.join(wasmRoot, variant, "gwen_core_bg.wasm"));
      expect(decoded.equals(expected)).toBe(true);
      expect(entry.nodeArtefactUrls(variant)).toEqual(urls);
    }
  });

  it("nodeArtefactUrls equals the gc helper result", () => {
    expect(typeof entry.nodeArtefactUrls).toBe("function");
    for (const variant of VARIANTS) {
      expect(entry.nodeArtefactUrls(variant)).toEqual(gcNodeArtefactUrls(variant));
    }
  });
});
