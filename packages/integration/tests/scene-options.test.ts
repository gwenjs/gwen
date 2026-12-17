import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const tscBin = require.resolve("typescript/bin/tsc");
const fixtureRoot = fileURLToPath(new URL("./fixtures/scene-options/", import.meta.url));
const TSC_TIMEOUT_MS = 120_000;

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
}

// `--pretty false` prints `file(line,col): error TSxxxx: message`.
function parseDiagnostics(stdout: string): Diagnostic[] {
  const found: Diagnostic[] = [];
  for (const text of stdout.split("\n")) {
    const match = /^(.+?)\((\d+),\d+\): error (TS\d+): /.exec(text);
    if (match === null) continue;
    found.push({
      file: (match[1] ?? "").replaceAll("\\", "/"),
      line: Number(match[2]),
      code: match[3] ?? "",
    });
  }
  return found;
}

function lineOf(file: string, source: string): number {
  const lines = readFileSync(file, "utf8").split("\n");
  const index = lines.findIndex((text) => text.includes(source));
  if (index === -1) throw new Error(`${file} has no line "${source}"`);
  return index + 1;
}

const withDir = join(fixtureRoot, "with");
let withRun: { status: number; stdout: string } | undefined;

/** One tsc run of `with/`, shared by the tests that read it. */
function runWith(): { status: number; stdout: string } {
  withRun ??= runTsc(withDir);
  return withRun;
}

describe("scene options augmentation", () => {
  it(
    "two module augmentations both apply to a scene options literal",
    () => {
      const run = runWith();
      expect(parseDiagnostics(run.stdout), run.stdout).toEqual([]);
      expect(run.status, run.stdout).toBe(0);
      // Each augmentation sits in its own file, and the literal reads both.
      expect(readFileSync(join(withDir, "free-ui.ts"), "utf8")).toContain(
        "freezeCoveredUi?: boolean",
      );
      expect(readFileSync(join(withDir, "assets.ts"), "utf8")).toContain(
        'assets?: "keep" | "release"',
      );
      const literal = readFileSync(join(withDir, "options.ts"), "utf8");
      expect(literal).toContain('overlay: "modal"');
      expect(literal).toContain("freezeCoveredUi: true");
      expect(literal).toContain('assets: "keep"');
    },
    TSC_TIMEOUT_MS * 2,
  );

  it(
    "an augmentation cannot retype a core key, tsc reports one TS2717",
    () => {
      const retypeDir = join(fixtureRoot, "retype");
      const run = runTsc(retypeDir);
      const conflicts = parseDiagnostics(run.stdout).filter((found) => found.code === "TS2717");
      expect(conflicts, run.stdout).toHaveLength(1);
      expect(conflicts[0]?.file, run.stdout).toBe("index.ts");
      expect(conflicts[0]?.line, run.stdout).toBe(
        lineOf(join(retypeDir, "index.ts"), "overlay?: boolean"),
      );
      expect(run.status, run.stdout).not.toBe(0);
    },
    TSC_TIMEOUT_MS * 2,
  );

  it(
    "the scene:stack read path types a satellite option and the core overlay",
    () => {
      const run = runWith();
      expect(parseDiagnostics(run.stdout), run.stdout).toEqual([]);
      const listener = readFileSync(join(withDir, "stack.ts"), "utf8");
      expect(listener).toContain('hook("scene:stack"');
      expect(listener).toContain("entries[0]?.options.freezeCoveredUi");
      expect(listener).toContain("Equal<typeof frozen, boolean | undefined>");
      expect(listener).toContain("Equal<typeof overlay, SceneOverlayKind | undefined>");
      expect(run.status, run.stdout).toBe(0);
    },
    TSC_TIMEOUT_MS * 2,
  );
});
