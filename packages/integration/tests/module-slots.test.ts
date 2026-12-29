/**
 * @file The types of the modules a module brings, on the real entry points. One `tsc` run of
 * `fixtures/module-slots/`: a line that ends with `// error: <text>` must fail with that text in its
 * message, and no other line may fail.
 */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const tscBin = require.resolve("typescript/bin/tsc");
const fixtureRoot = fileURLToPath(new URL("./fixtures/module-slots/", import.meta.url));
const TSC_TIMEOUT_MS = 180_000;
const SHARED = ["kits.ts", "input.ts"];

/** The pre-push hook exports `GIT_*`: a child process must not inherit them. */
function scrubbedEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith("GIT_") && value !== undefined) env[key] = value;
  }
  return env;
}

function runTsc(): string {
  try {
    execFileSync(process.execPath, [tscBin, "-p", "tsconfig.json", "--pretty", "false"], {
      cwd: fixtureRoot,
      env: scrubbedEnv(),
      encoding: "utf8",
      timeout: TSC_TIMEOUT_MS,
      maxBuffer: 16 * 1024 * 1024,
    });
    return "";
  } catch (error) {
    if (typeof error !== "object" || error === null || !("stdout" in error)) throw error;
    const { stdout } = error;
    if (typeof stdout !== "string" || !stdout.includes("error TS")) throw error;
    return stdout;
  }
}

interface Diagnostic {
  file: string;
  line: number;
  message: string;
}

/** `--pretty false` prints `file(line,col): error TSxxxx: message`, then indented lines. */
function parseDiagnostics(stdout: string): Diagnostic[] {
  const found: Diagnostic[] = [];
  for (const text of stdout.split("\n")) {
    const last = found.at(-1);
    const match = /^(.+?)\((\d+),\d+\): error TS\d+: (.*)$/.exec(text);
    if (match !== null) {
      const [, file = "", line = "0", message = ""] = match;
      found.push({ file: file.replaceAll("\\", "/"), line: Number(line), message });
    } else if (text.startsWith(" ") && last !== undefined) {
      last.message += ` ${text.trim()}`;
    } else if (text.startsWith("error TS")) {
      found.push({ file: "", line: 0, message: text });
    }
  }
  return found;
}

let diagnostics: Diagnostic[] | undefined;

/** The faults of one fixture that `tsc` did not report, and the errors nobody asked for. */
function mismatches(file: string): string[] {
  diagnostics ??= parseDiagnostics(runTsc());
  const found = diagnostics.filter((each) => [file, "", ...SHARED].includes(each.file));
  const wanted = readFileSync(`${fixtureRoot}${file}`, "utf8")
    .split("\n")
    .flatMap((text, index) => {
      const [, fault] = text.split("// error: ");
      return fault === undefined ? [] : [{ line: index + 1, fault }];
    });
  const missing = wanted
    .filter(({ line, fault }) => {
      return !found.some((d) => d.file === file && d.line === line && d.message.includes(fault));
    })
    .map(({ line, fault }) => `${file}:${line} has no error about "${fault}"`);
  const unwanted = found
    .filter((d) => d.file !== file || !wanted.some(({ line }) => line === d.line))
    .map((d) => `${d.file}:${d.line} ${d.message.slice(0, 160)}`);
  return [...missing, ...unwanted];
}

function check(file: string): void {
  expect(mismatches(file)).toEqual([]);
}

describe("the types of brought modules", () => {
  const timeout = TSC_TIMEOUT_MS + 10_000;

  it("wrong names are type errors", () => check("a1-names.ts"), timeout);
  it("a game tunes physics2d", () => check("a2-tune.ts"), timeout);
  it("false needs an optional slot", () => check("a3-false.ts"), timeout);
  it("a slot accepts another module", () => check("a4-replace.ts"), timeout);
  it("a kit leaves a slot empty", () => check("a15-empty.ts"), timeout);
  it("option modules is a type error", () => check("a5-option.ts"), timeout);
  it("explicit options refuse slots", () => check("a6-explicit.ts"), timeout);
  it("schema and kit share entry types", () => check("a7-shared.ts"), timeout);
  it("a plain module keeps its types", () => check("a10-plain.ts"), timeout);
});
