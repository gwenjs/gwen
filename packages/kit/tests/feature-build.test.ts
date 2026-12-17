import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const kitIndex = fileURLToPath(new URL("../src/index.ts", import.meta.url));
const schemaIndex = fileURLToPath(new URL("../../schema/src/index.ts", import.meta.url));

/** A satellite that imports kit only and gates `followTimeScale` behind its module flag. */
const GATED = `import { featureDisabled } from "@gwenjs/kit";

declare const __GWEN_AUDIO_TIMESCALE__: boolean | undefined;

const on = typeof __GWEN_AUDIO_TIMESCALE__ !== "undefined" ? __GWEN_AUDIO_TIMESCALE__ : true;

function followTimeScale(): string {
  if (!on) throw featureDisabled("AUDIO", "audioTimeScale", "followTimeScale");
  return "followed";
}

let outcome: string;
try {
  outcome = followTimeScale();
} catch (error) {
  outcome = error instanceof Error && "code" in error ? \`\${String(error.code)}|\${error.message}\` : "other";
}
export { outcome };
`;

const UNUSED = `import { featureDisabled } from "@gwenjs/kit";

export const answer = 42;
`;

const CALLED = `import { featureDisabled } from "@gwenjs/kit";

export const fail = () => featureDisabled("AUDIO", "audioTimeScale", "followTimeScale");
`;

// Both vitest projects load this file. One project is enough for real builds.
describe("featureDisabled in prod builds", () => {
  let dir = "";
  let run = 0;

  beforeAll(() => {
    if (!__GWEN_DEV__) return;
    dir = mkdtempSync(path.join(os.tmpdir(), "gwen-kit-feature-"));
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "package.json"), '{ "name": "fixture", "type": "module" }');
    writeFileSync(path.join(dir, "gated.ts"), GATED);
    writeFileSync(path.join(dir, "unused.ts"), UNUSED);
    writeFileSync(path.join(dir, "called.ts"), CALLED);
  });

  afterAll(() => {
    if (dir !== "") rmSync(dir, { recursive: true, force: true });
  });

  /** Builds `entry` as a library with the given defines and gives the path of the output. */
  async function bundle(
    entry: string,
    define: Readonly<Record<string, string>>,
    minify: boolean,
  ): Promise<string> {
    run += 1;
    const outDir = path.join(dir, `out-${run}`);
    try {
      await build({
        root: dir,
        configFile: false,
        logLevel: "silent",
        resolve: {
          alias: [
            { find: /^@gwenjs\/kit$/, replacement: kitIndex },
            { find: /^@gwenjs\/schema$/, replacement: schemaIndex },
          ],
        },
        define,
        build: {
          outDir,
          minify,
          emptyOutDir: true,
          lib: { entry: path.join(dir, entry), formats: ["es"], fileName: "out" },
        },
      });
    } catch (error) {
      // The build fails when kit has no `featureDisabled`: report it as a failed expectation.
      expect(String(error), `${entry} builds`).toBe("");
    }
    return path.join(outDir, "out.js");
  }

  async function outcomeOf(define: Readonly<Record<string, string>>): Promise<unknown> {
    const file = await bundle("gated.ts", { __GWEN_DEV__: "false", ...define }, false);
    const loaded: unknown = await import(pathToFileURL(file).href);
    return typeof loaded === "object" && loaded !== null && "outcome" in loaded
      ? loaded.outcome
      : undefined;
  }

  it.runIf(__GWEN_DEV__)(
    "prod builds on, off, no define",
    async () => {
      expect(await outcomeOf({ __GWEN_AUDIO_TIMESCALE__: "true" }), "flag on").toBe("followed");
      const off = await outcomeOf({ __GWEN_AUDIO_TIMESCALE__: "false" });
      expect(off, "flag off").toEqual(expect.stringMatching(/^AUDIO:FEATURE_DISABLED\|/));
      expect(off, "flag off").toEqual(
        expect.stringContaining("features.audioTimeScale is off (followTimeScale)"),
      );
      expect(await outcomeOf({}), "no define").toBe("followed");
    },
    60_000,
  );

  it.runIf(__GWEN_DEV__)(
    "unused helper leaves no text",
    async () => {
      for (const dev of ["true", "false"]) {
        const text = readFileSync(await bundle("unused.ts", { __GWEN_DEV__: dev }, true), "utf8");
        expect(text, `dev ${dev}`).not.toContain("needs the build feature");
        expect(text, `dev ${dev}`).not.toContain("FEATURE_DISABLED");
      }
      // The same build holds both texts as soon as the helper is called.
      const withDev = readFileSync(
        await bundle("called.ts", { __GWEN_DEV__: "true" }, true),
        "utf8",
      );
      expect(withDev).toContain("needs the build feature");
      expect(withDev).toContain("FEATURE_DISABLED");
      const prod = readFileSync(await bundle("called.ts", { __GWEN_DEV__: "false" }, true), "utf8");
      expect(prod).toContain("FEATURE_DISABLED");
      expect(prod).not.toContain("needs the build feature");
    },
    60_000,
  );
});
