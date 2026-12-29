/**
 * @file The declarations a package publishes for its modules. One `tsc` run emits
 * `fixtures/module-declarations/`, then a second one, the game, reads the emitted `.d.ts` from
 * `game/`: a line that ends with `// error: <text>` must fail with that text in its message, and no
 * other line may fail.
 */

import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const tscBin = require.resolve("typescript/bin/tsc");
const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const fixtures = "packages/integration/tests/fixtures/module-declarations";
const fixtureRoot = join(repoRoot, fixtures);
const TSC_TIMEOUT_MS = 180_000;
/** The helpers of `GwenModuleFactory`: none is exported, so none may show in a declaration. */
const HELPERS = /module\/factory|\b(Brought|BringerArgument|Factory(Slots|Argument|Call))\b/;

/** The pre-push hook exports `GIT_*`: a child process must not inherit them. */
function scrubbedEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith("GIT_") && value !== undefined) env[key] = value;
  }
  return env;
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

/** The diagnostics of one `tsc` run. A type error is a result, not a failure of the harness. */
function runTsc(cwd: string, args: readonly string[]): Diagnostic[] {
  try {
    execFileSync(process.execPath, [tscBin, "-p", "tsconfig.json", "--pretty", "false", ...args], {
      cwd,
      env: scrubbedEnv(),
      encoding: "utf8",
      timeout: TSC_TIMEOUT_MS,
      maxBuffer: 16 * 1024 * 1024,
    });
    return [];
  } catch (error) {
    if (typeof error !== "object" || error === null || !("stdout" in error)) throw error;
    const { stdout } = error;
    if (typeof stdout !== "string" || !stdout.includes("error TS")) throw error;
    return parseDiagnostics(stdout);
  }
}

interface Build {
  out: string;
  emit: Diagnostic[];
  game: Diagnostic[];
}

let built: Build | undefined;

/** Emits the modules under a temporary folder, then checks the game files beside them. */
function build(): Build {
  if (built !== undefined) return built;
  const out = mkdtempSync(join(tmpdir(), "module-declarations-"));
  // `rootDir` is the repository: the sources `tsc` reaches must not emit beside themselves.
  const emit = runTsc(fixtureRoot, ["--rootDir", repoRoot, "--outDir", out]);
  const game = join(out, fixtures, "game");
  cpSync(join(fixtureRoot, "game"), game, { recursive: true });
  const config = {
    extends: join(repoRoot, "tsconfig.base.json"),
    compilerOptions: {
      noEmit: true,
      skipLibCheck: true,
      types: ["node"],
      typeRoots: [join(repoRoot, "packages/integration/node_modules/@types")],
    },
    include: ["*.ts"],
  };
  writeFileSync(join(game, "tsconfig.json"), JSON.stringify(config));
  built = { out, emit, game: runTsc(game, []) };
  return built;
}

/** The emitted `.d.ts` of one module, empty when `tsc` wrote none. */
function declarations(name: string): string {
  const path = join(build().out, fixtures, `${name}.d.ts`);
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

/** True for a diagnostic of one fixture, or of a file that is no fixture at all. */
function concerns(diagnostic: Diagnostic, file: string): boolean {
  return diagnostic.file === file || diagnostic.file === "" || diagnostic.file.includes("/");
}

function emitErrors(name: string): string[] {
  return build()
    .emit.filter((d) => concerns(d, `${name}.ts`))
    .map((d) => `${d.file}:${d.line} ${d.message.slice(0, 160)}`);
}

/** The faults of one game file that `tsc` did not report, and the errors nobody asked for. */
function gameMismatches(name: string): string[] {
  const file = `${name}.ts`;
  const found = build().game.filter((d) => concerns(d, file));
  const wanted = readFileSync(join(fixtureRoot, "game", file), "utf8")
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

/** The declaration of `constant` names the factory type: it does not write it out. */
function namedFactory(constant: string): RegExp {
  return new RegExp(
    `declare const ${constant}: (import\\("@gwenjs/kit/module"\\)\\.)?GwenModuleFactory<`,
  );
}

afterAll(() => {
  if (built !== undefined) rmSync(built.out, { recursive: true, force: true });
});

describe("the declarations of modules", { timeout: 2 * TSC_TIMEOUT_MS + 10_000 }, () => {
  it("the declarations of a module name its factory and options", () => {
    const text = declarations("named");

    expect(emitErrors("named")).toEqual([]);
    expect(text).toMatch(namedFactory("_default"));
    expect(text).toContain("GwenModuleFactory<NamedOptions");
    expect(text).not.toContain("=>");
    expect(text).not.toContain("GwenModuleCall");
    expect(text).not.toMatch(HELPERS);
  });

  it("a game fills the names of an option and a wrong one fails", () => {
    expect(emitErrors("merged")).toEqual([]);
    expect(gameMismatches("merged")).toEqual([]);
  });

  it("a hidden type in an option emits its declarations", () => {
    expect(emitErrors("hidden")).toEqual([]);
    expect(declarations("hidden")).toMatch(namedFactory("hidden"));
    expect(declarations("hidden")).not.toMatch(HELPERS);
  });

  it("a module that brings others keeps its name and its slots", () => {
    const text = declarations("kits");

    expect(emitErrors("kits")).toEqual([]);
    expect(text).toMatch(namedFactory("rig"));
    expect(text).toMatch(namedFactory("stage"));
    expect(text).not.toMatch(HELPERS);
    expect(gameMismatches("kits")).toEqual([]);
  });

  it("a module that brings none keeps its name and refuses modules", () => {
    const text = declarations("plain");

    expect(emitErrors("plain")).toEqual([]);
    expect(text).toMatch(namedFactory("sound"));
    expect(text).toMatch(namedFactory("bare"));
    expect(text).not.toMatch(HELPERS);
    expect(gameMismatches("plain")).toEqual([]);
  });
});
