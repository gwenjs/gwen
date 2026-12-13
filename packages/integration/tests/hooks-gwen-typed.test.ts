import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cpSync, existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { gwen } from "@gwenjs/vite";
import { build } from "vite";

const require = createRequire(import.meta.url);
const tscBin = require.resolve("typescript/bin/tsc");
const fixtureRoot = fileURLToPath(new URL("./fixtures/hooks-gwen-typed/", import.meta.url));
const fixturesDir = fileURLToPath(new URL("./fixtures/", import.meta.url));

function copyFixture(): string {
  // Same depth as the fixture so tsconfig `extends` still reaches the repo base.
  const runDir = join(fixturesDir, `hooks-gwen-typed-run-${randomUUID()}`);
  cpSync(fixtureRoot, runDir, { recursive: true });
  return runDir;
}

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
      timeout: 120_000,
    });
    return { status: 0, stdout };
  } catch (error) {
    if (!isExecFailure(error)) throw error;
    const stdout = typeof error.stdout === "string" ? error.stdout : "";
    return { status: error.status, stdout };
  }
}

/** Every file path under `dir`, relative to it. */
function filesUnder(dir: string, prefix = ""): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(join(dir, prefix), { withFileTypes: true })) {
    const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) found.push(...filesUnder(dir, relative));
    else found.push(relative);
  }
  return found;
}

describe("a hook declared in src/hooks.ts under gwen() alone", () => {
  it("a hook declared in src/hooks.ts is typed with only gwen() and no augmentation", async () => {
    const runDir = copyFixture();
    try {
      await build({
        configFile: false,
        root: runDir,
        mode: "production",
        logLevel: "silent",
        plugins: gwen(),
        // Vite resolves `localhost` twice per config when `server.host` is unset: a slow lookup.
        server: { host: "127.0.0.1" },
        build: {
          write: false,
          minify: false,
          rollupOptions: { input: join(runDir, "src", "main.ts") },
        },
      });
      const dtsFile = join(runDir, ".gwen", "types", "hooks.d.ts");
      expect(existsSync(dtsFile)).toBe(true);
      expect(readFileSync(dtsFile, "utf8")).toContain("InferHooks<typeof gameHooks>");

      for (const file of filesUnder(join(runDir, "src"))) {
        const text = readFileSync(join(runDir, "src", file), "utf8");
        expect(text, file).not.toContain("interface GwenRuntimeHooks");
      }

      const result = runTsc(runDir);
      expect(result.stdout).toBe("");
      expect(result.status).toBe(0);
    } finally {
      rmSync(runDir, { recursive: true, force: true });
    }
  }, 120_000);
});
