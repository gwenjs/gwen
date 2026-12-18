import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const tscBin = require.resolve("typescript/bin/tsc");
const fixtureRoot = fileURLToPath(new URL("./fixtures/scene-refusals/", import.meta.url));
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

function runTsc(): string {
  const project = join(fixtureRoot, "tsconfig.json");
  try {
    return execFileSync(process.execPath, [tscBin, "-p", project, "--pretty", "false"], {
      cwd: fixtureRoot,
      env: scrubbedEnv(),
      encoding: "utf8",
      timeout: TSC_TIMEOUT_MS,
    });
  } catch (error) {
    if (!isExecFailure(error)) throw error;
    return typeof error.stdout === "string" ? error.stdout : "";
  }
}

interface Diagnostic {
  line: string;
  code: string;
  message: string;
}

/** `--pretty false` prints `file(line,col): error TSxxxx: message`. Each is keyed by its source line. */
function diagnosticsOf(stdout: string): Diagnostic[] {
  const sources = readFileSync(join(fixtureRoot, "src", "navigate.ts"), "utf8").split("\n");
  const found: Diagnostic[] = [];
  for (const text of stdout.split("\n")) {
    const match = /^(.+?)\((\d+),\d+\): error (TS\d+): (.*)$/.exec(text);
    if (match === null) continue;
    const file = (match[1] ?? "").replaceAll("\\", "/");
    const source = file === "src/navigate.ts" ? (sources[Number(match[2]) - 1] ?? "") : file;
    found.push({ line: source.trim(), code: match[3] ?? "", message: match[4] ?? "" });
  }
  return found;
}

describe("scene navigation refusals", () => {
  it(
    "replace to an overlay name is refused while push to it compiles",
    () => {
      const stdout = runTsc();
      const refused = diagnosticsOf(stdout).map((found) => ({
        line: found.line,
        code: found.code,
        argument: /^Argument of type '"(\w+)"'/.exec(found.message)?.[1],
      }));

      expect(refused, stdout).toEqual([
        { line: 'void scenes.replace("Pause");', code: "TS2345", argument: "Pause" },
        { line: 'void scenes.replace("Nowhere");', code: "TS2345", argument: "Nowhere" },
        { line: 'void scenes.push("Nowhere");', code: "TS2345", argument: "Nowhere" },
        { line: 'void scenes.close("Nowhere");', code: "TS2345", argument: "Nowhere" },
      ]);
    },
    TSC_TIMEOUT_MS * 2,
  );
});
