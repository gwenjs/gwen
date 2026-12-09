import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import * as entry from "../../src/testing.js";

describe("wasm artefact lookups from another working directory", () => {
  it("artefact helpers give the same results from another working directory", () => {
    expect(typeof entry.wasmArtifactPath).toBe("function");
    expect(typeof entry.wasmArtifactDir).toBe("function");
    expect(typeof entry.nodeArtefactUrls).toBe("function");
    const before = {
      file: entry.wasmArtifactPath("light", "gwen_core_factory.js"),
      dir: entry.wasmArtifactDir("light"),
      root: entry.wasmArtifactDir(),
      urls: entry.nodeArtefactUrls("physics2d"),
    };
    const origin = process.cwd();
    const elsewhere = mkdtempSync(path.join(tmpdir(), "gwen-wasm-cwd-"));
    try {
      process.chdir(elsewhere);
      expect(process.cwd()).not.toBe(origin);
      expect(entry.wasmArtifactPath("light", "gwen_core_factory.js")).toBe(before.file);
      expect(entry.wasmArtifactDir("light")).toBe(before.dir);
      expect(entry.wasmArtifactDir()).toBe(before.root);
      expect(entry.nodeArtefactUrls("physics2d")).toEqual(before.urls);
    } finally {
      process.chdir(origin);
      rmSync(elsewhere, { recursive: true, force: true });
    }
  });
});
