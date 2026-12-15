import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { GwenEngineBase } from "@gwenjs/schema";
import type { GwenEngine } from "@gwenjs/core";
import * as core from "@gwenjs/core";
import * as contextModule from "../../src/engine/engine-local";
import * as rejectedHookModule from "../../src/hooks/report-rejected-hook";
import { createEngine } from "@gwenjs/core/node";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

type Narrower = (base: GwenEngineBase) => GwenEngine;

function asFullEngine(): Narrower {
  expect(typeof core.asFullEngine).toBe("function");
  return core.asFullEngine;
}

function readText(relative: string): string {
  return readFileSync(path.join(repoRoot, relative), "utf8");
}

function asFullEngineSentence(text: string): string {
  const at = text.indexOf("asFullEngine");
  expect(at).toBeGreaterThanOrEqual(0);
  const start = text.lastIndexOf(".", at) + 1;
  const end = text.indexOf(".", at);
  expect(end).toBeGreaterThan(at);
  return text.slice(start, end + 1);
}

describe("asFullEngine from @gwenjs/core", () => {
  it("returns the setup engine typed with errors and frameCount", async () => {
    const narrow = asFullEngine();
    const engine = await createEngine();
    try {
      let received: GwenEngineBase | undefined;
      let narrowed: GwenEngine | undefined;
      await engine.use({
        name: "as-full-engine-public",
        setup(base) {
          received = base;
          narrowed = narrow(base);
        },
      });
      expect(narrowed).toBe(received);
      expect(narrowed?.errors).toBe(engine.errors);
      expect(narrowed?.frameCount).toBe(engine.frameCount);
    } finally {
      await engine.stop();
    }
  });

  it("root and internal export the same two functions", () => {
    expect(typeof core.reportRejectedHook).toBe("function");
    expect(typeof core.asFullEngine).toBe("function");
    expect(core.reportRejectedHook).toBe(rejectedHookModule.reportRejectedHook);
    expect(core.asFullEngine).toBe(contextModule.asFullEngine);
  });

  it("declares the public GwenEngine type as its return type", () => {
    const text = readText("packages/core/src/engine/engine-local.ts");
    const start = text.indexOf("export function asFullEngine(");
    expect(start).toBeGreaterThanOrEqual(0);
    const signature = text.slice(start, text.indexOf("{", start));
    expect(signature.replace(/\s+/g, " ").trim()).toBe(
      "export function asFullEngine(base: GwenEngineBase): GwenEngine",
    );
  });

  it("overview docs and CLAUDE.md name the root entry for asFullEngine", () => {
    const pages = [
      ["docs/kit/overview.md", "from"],
      ["docs/fr/kit/overview.md", "depuis"],
      ["CLAUDE.md", "from"],
    ] as const;
    const sentences = pages.map(([file]) => asFullEngineSentence(readText(file)));
    expect(sentences.every((sentence) => !sentence.includes("@gwenjs/core/internal"))).toBe(true);
    for (const [index, page] of pages.entries()) {
      const word = page[1];
      const sentence = sentences[index] ?? "";
      expect(sentence).toContain(word);
      expect(sentence).toContain("@gwenjs/core");
    }
  });
});
