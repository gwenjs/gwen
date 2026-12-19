import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import config from "../vitest.config.ts";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const vitestBin = join(
  dirname(createRequire(import.meta.url).resolve("vitest/package.json")),
  "vitest.mjs",
);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** The `typecheck` block of the `dev` project of the camera-core vitest config. */
function devTypecheck(): unknown {
  const projects: unknown = config.test?.projects;
  if (!Array.isArray(projects)) return undefined;
  for (const project of projects) {
    if (!isRecord(project) || !isRecord(project.test)) continue;
    if (project.test.name === "dev") return project.test.typecheck;
  }
  return undefined;
}

const fixtures: string[] = [];

/**
 * Builds a throw-away package in the OS temp dir: it holds the real `typecheck` block of the
 * camera-core `dev` project, one `tests/types` file, and a link to camera-core's node_modules.
 * It sits outside the repo, so no parent `tsc` or `vitest` run sees the file.
 */
function fixture(assertion: string): string {
  const root = mkdtempSync(join(tmpdir(), "camera-typecheck-"));
  fixtures.push(root);
  mkdirSync(join(root, "tests", "types"), { recursive: true });
  symlinkSync(join(packageDir, "node_modules"), join(root, "node_modules"), "dir");
  const block = devTypecheck();
  const tsconfig =
    isRecord(block) && typeof block.tsconfig === "string" ? block.tsconfig : "tsconfig.test.json";
  writeFileSync(
    join(root, tsconfig),
    JSON.stringify({
      compilerOptions: {
        target: "ES2022",
        module: "ESNext",
        moduleResolution: "Bundler",
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        types: [],
      },
      include: ["tests"],
    }),
  );
  writeFileSync(
    join(root, "vitest.config.mjs"),
    `export default ${JSON.stringify({ test: { projects: [{ test: { name: "dev", typecheck: block } }] } })};\n`,
  );
  writeFileSync(
    join(root, "tests", "types", "assertion.test-d.ts"),
    `import { expectTypeOf, it } from "vitest";\nit("holds", () => {\n  ${assertion}\n});\n`,
  );
  return root;
}

function runVitest(root: string): { status: number | null; output: string } {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.startsWith("VITEST")) env[key] = value;
  }
  const run = spawnSync(process.execPath, [vitestBin, "run", "--project", "dev"], {
    cwd: root,
    env,
    encoding: "utf8",
    timeout: 50_000,
  });
  return { status: run.status, output: `${run.stdout}\n${run.stderr}` };
}

afterEach(() => {
  for (const root of fixtures.splice(0)) rmSync(root, { recursive: true, force: true });
});

// The dev and prod projects both run this test. Each run has its own temp dir, so they never meet.
describe("camera-core typecheck run", () => {
  it("a wrong expectTypeOf in tests/types fails vitest run", { timeout: 60_000 }, () => {
    const wrong = runVitest(fixture("expectTypeOf<string>().toEqualTypeOf<number>();"));
    expect(wrong.output).toContain("assertion.test-d.ts");
    expect(wrong.status).not.toBe(0);

    const right = runVitest(fixture("expectTypeOf<string>().toEqualTypeOf<string>();"));
    expect(right.output).toContain("1 passed");
    expect(right.status).toBe(0);
  });
});
