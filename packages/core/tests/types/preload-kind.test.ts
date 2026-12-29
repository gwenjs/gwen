/** The type of `ScenePreloadEvent.kind`, compiled against the core sources. */
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const accepted = resolve(here, "preload-kind.test-d.ts");
const refused = resolve(here, "preload-kind.probe.ts");
const probe = [
  'import type { ScenePreloadEvent } from "@gwenjs/schema";',
  "declare const event: ScenePreloadEvent;",
  'export const compared = event.kind === "overlay";',
  'export const assigned: ScenePreloadEvent["kind"] = "overlay";',
];

/** The lines the compiler refuses, in the type test and in the probe. */
function refusedLines(): number[][] {
  const config = resolve(here, "../../tsconfig.test.json");
  const system = { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} };
  const parsed = ts.getParsedCommandLineOfConfigFile(config, { types: [] }, system);
  if (parsed === undefined) return expect.fail("no tsconfig.test.json");
  const host = ts.createCompilerHost(parsed.options, true);
  const { fileExists, readFile } = host;
  host.fileExists = (path) => path === refused || fileExists(path);
  host.readFile = (path) => (path === refused ? probe.join("\n") : readFile(path));
  const program = ts.createProgram([accepted, refused], parsed.options, host);
  return [accepted, refused].map((file) => {
    const source = program.getSourceFile(file);
    if (source === undefined) return expect.fail(`${file} is not in the program`);
    const reported = ts.getPreEmitDiagnostics(program, source);
    const lines = reported.map((d) => source.getLineAndCharacterOfPosition(d.start ?? 0).line + 1);
    return [...new Set(lines)].sort((a, b) => a - b);
  });
}

describe("scene preload types, compiled against the core sources", () => {
  it("a wrong preload kind is refused", () => {
    // Probe lines 3 and 4 name a kind that does not exist.
    expect(refusedLines()).toEqual([[], [3, 4]]);
  }, 120_000);
});
