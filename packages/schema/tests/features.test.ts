import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { GWEN_ENGINE_FEATURES } from "@gwenjs/schema";

const require = createRequire(import.meta.url);
const tscBin = require.resolve("typescript/bin/tsc");
const fixtureRoot = fileURLToPath(new URL("./fixtures/features-augmentation/", import.meta.url));
const featuresSourcePath = fileURLToPath(new URL("../src/features.ts", import.meta.url));
const errorsSourcePath = fileURLToPath(new URL("../src/errors.ts", import.meta.url));
const snapshotPath = fileURLToPath(new URL("../public-api.snap.json", import.meta.url));
const TSC_TIMEOUT_MS = 120_000;

const ENGINE_FEATURES = [
  "scenes",
  "sceneNavigation",
  "sceneStack",
  "sceneKeepAlive",
  "sceneGuards",
  "scenePreload",
  "sceneHistory",
  "simulationHold",
  "hiddenHold",
  "prefabInit",
  "actorWithoutPrefab",
  "actorPlace3d",
];

/** The pre-push hook exports `GIT_*`: a child process must not inherit them. */
function scrubbedEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith("GIT_")) continue;
    if (value !== undefined) env[key] = value;
  }
  return env;
}

function isExecFailure(value: unknown): value is { status: number; stdout: string } {
  if (typeof value !== "object" || value === null || !("status" in value)) return false;
  return typeof value.status === "number";
}

function runTsc(runDir: string): { status: number; stdout: string } {
  const project = join(runDir, "tsconfig.json");
  try {
    const stdout = execFileSync(process.execPath, [tscBin, "-p", project, "--pretty", "false"], {
      cwd: runDir,
      env: scrubbedEnv(),
      encoding: "utf8",
      timeout: TSC_TIMEOUT_MS,
    });
    return { status: 0, stdout };
  } catch (error) {
    if (!isExecFailure(error)) throw error;
    const stdout = typeof error.stdout === "string" ? error.stdout : "";
    return { status: error.status, stdout };
  }
}

interface Diagnostic {
  file: string;
  line: number;
  code: string;
  message: string;
}

// `--pretty false` prints `file(line,col): error TSxxxx: message`.
function parseDiagnostics(stdout: string): Diagnostic[] {
  const found: Diagnostic[] = [];
  for (const text of stdout.split("\n")) {
    const match = /^(.+?)\((\d+),\d+\): error (TS\d+): (.*)$/.exec(text);
    if (match === null) continue;
    found.push({
      file: (match[1] ?? "").replaceAll("\\", "/"),
      line: Number(match[2]),
      code: match[3] ?? "",
      message: match[4] ?? "",
    });
  }
  return found;
}

function lineOf(runDir: string, source: string): number {
  const lines = readFileSync(join(runDir, "index.ts"), "utf8").split("\n");
  const index = lines.findIndex((text) => text.includes(source));
  if (index === -1) throw new Error(`index.ts has no line "${source}"`);
  return index + 1;
}

interface PublicSurface {
  values: readonly string[];
  types: readonly string[];
}

function isStringList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function readRootSurface(): PublicSurface {
  const snapshot: unknown = JSON.parse(readFileSync(snapshotPath, "utf8"));
  if (typeof snapshot !== "object" || snapshot === null || !("." in snapshot)) {
    throw new Error("public-api.snap.json has no root entry");
  }
  const root = snapshot["."];
  if (typeof root !== "object" || root === null) throw new Error("root entry is not an object");
  if (!("values" in root) || !("types" in root)) throw new Error("root entry misses a list");
  if (!isStringList(root.values) || !isStringList(root.types)) {
    throw new Error("root lists are not string lists");
  }
  return { values: root.values, types: root.types };
}

describe("schema features", () => {
  it("GWEN_ENGINE_FEATURES lists the ten engine features in order and is frozen", () => {
    expect(GWEN_ENGINE_FEATURES).toEqual(ENGINE_FEATURES);
    expect(Object.isFrozen(GWEN_ENGINE_FEATURES)).toBe(true);
    expect(() => Array.prototype.push.call(GWEN_ENGINE_FEATURES, "extra")).toThrow(TypeError);
    expect(GWEN_ENGINE_FEATURES).toHaveLength(ENGINE_FEATURES.length);
  });

  it("actorPlace3d is an engine feature with its global", () => {
    expect(GWEN_ENGINE_FEATURES.at(-1)).toBe("actorPlace3d");
    const source = readFileSync(featuresSourcePath, "utf8");
    expect(source).toContain("\n * - `actorPlace3d`: ");
    expect(source).toContain("\n  actorPlace3d: boolean;\n");
    expect(readFileSync(errorsSourcePath, "utf8")).toContain(
      "\n  var __GWEN_ACTOR_PLACE_3D__: boolean | undefined;\n",
    );
  });

  it("GWEN_ENGINE_FEATURES freeze call is marked pure", () => {
    const source = readFileSync(featuresSourcePath, "utf8");
    expect(source).toMatch(/GWEN_ENGINE_FEATURES[^=]*=\s*\/\* @__PURE__ \*\/ Object\.freeze\(/);
  });

  it(
    "a module augmentation of GwenFeatureRegistry adds a key, and without it the key is refused",
    () => {
      const withDir = join(fixtureRoot, "with");
      const withResult = runTsc(withDir);
      expect(parseDiagnostics(withResult.stdout), withResult.stdout).toEqual([]);
      expect(withResult.status, withResult.stdout).toBe(0);

      const withoutDir = join(fixtureRoot, "without");
      const withoutResult = runTsc(withoutDir);
      const diagnostics = parseDiagnostics(withoutResult.stdout);
      expect(diagnostics, withoutResult.stdout).toHaveLength(1);
      const [found] = diagnostics;
      expect(found?.file, withoutResult.stdout).toBe("index.ts");
      expect(found?.code, withoutResult.stdout).toBe("TS2353");
      expect(found?.line, withoutResult.stdout).toBe(lineOf(withoutDir, "audioTimeScale: true"));
      expect(found?.message, withoutResult.stdout).toContain("audioTimeScale");
    },
    TSC_TIMEOUT_MS * 2,
  );

  it(
    "topLevel typechecks on the option rule only",
    () => {
      const head = `from: "@demo/viewer"`;
      const forms = {
        option: `call: "useViewer", ${head}, option: "clock"`,
        imported: `import: "useViewer", ${head}`,
        compared: `call: "useViewer", ${head}, argument: 0, value: "real"`,
        service: `service: "viewer"`,
      };
      const source = [`import type { GwenFeatureRule } from "@gwenjs/schema";`];
      for (const [name, keys] of Object.entries(forms)) {
        source.push(`export const ${name}: GwenFeatureRule = { ${keys} };`);
        source.push(`export const ${name}Top: GwenFeatureRule = { ${keys}, topLevel: true };`);
      }
      const runDir = mkdtempSync(join(tmpdir(), "gwen-top-level-types-"));
      try {
        writeFileSync(join(runDir, "index.ts"), `${source.join("\n")}\n`);
        writeFileSync(
          join(runDir, "tsconfig.json"),
          JSON.stringify({
            extends: join(fixtureRoot, "with", "tsconfig.json"),
            include: ["index.ts"],
          }),
        );
        const result = runTsc(runDir);
        const refused = parseDiagnostics(result.stdout).map((one) => one.line);
        expect(refused, result.stdout).toEqual(
          ["importedTop", "comparedTop", "serviceTop"].map((name) =>
            lineOf(runDir, `const ${name}:`),
          ),
        );
      } finally {
        rmSync(runDir, { recursive: true, force: true });
      }
    },
    TSC_TIMEOUT_MS,
  );

  it(
    "a method rule is typed",
    () => {
      const head = `method: "shake", option: "clock"`;
      const taken = {
        bare: head,
        full: `${head}, value: "real", argument: 1, topLevel: true, what: "a shake"`,
      };
      const refused = {
        noMethod: `option: "clock"`,
        noOption: `method: "shake"`,
        from: `${head}, from: "@demo/viewer"`,
        imported: `${head}, import: "useViewer"`,
        called: `${head}, call: "useViewer"`,
        calledFrom: `${head}, call: "useViewer", from: "@demo/viewer"`,
        service: `${head}, service: "viewer"`,
        doubt: `${head}, doubt: true`,
      };
      const source = [`import type { GwenFeatureRule } from "@gwenjs/schema";`];
      for (const [name, keys] of Object.entries({ ...taken, ...refused })) {
        // Through a variable: no excess property check, so the type itself has to refuse a key.
        source.push(`const ${name} = { ${keys} } as const;`);
        source.push(`export const ${name}Rule: GwenFeatureRule = ${name};`);
      }
      const runDir = mkdtempSync(join(tmpdir(), "gwen-method-rule-types-"));
      try {
        writeFileSync(join(runDir, "index.ts"), `${source.join("\n")}\n`);
        writeFileSync(
          join(runDir, "tsconfig.json"),
          JSON.stringify({
            extends: join(fixtureRoot, "with", "tsconfig.json"),
            include: ["index.ts"],
          }),
        );
        const result = runTsc(runDir);
        const lines = parseDiagnostics(result.stdout).map((one) => one.line);
        expect([...new Set(lines)], result.stdout).toEqual(
          Object.keys(refused).map((name) => lineOf(runDir, `const ${name}Rule:`)),
        );
      } finally {
        rmSync(runDir, { recursive: true, force: true });
      }
    },
    TSC_TIMEOUT_MS,
  );

  it("public-api.snap.json lists the feature exports", () => {
    const surface = readRootSurface();
    expect(surface.values).toContain("GWEN_ENGINE_FEATURES");
    for (const name of [
      "GwenFeatureRegistry",
      "GwenFeatureName",
      "GwenFeaturesConfig",
      "GwenFeatureRule",
      "GwenFeatureDeclaration",
      "GwenModuleFeature",
    ]) {
      expect(surface.types, name).toContain(name);
    }
  });
});
