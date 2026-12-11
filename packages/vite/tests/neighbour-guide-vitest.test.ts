/**
 * A plugin package of `node_modules` whose built file imports `#gwen/system` (renderer-core, as
 * measured on PR #1058) is loaded by a vitest config. The config is the one `docs/kit/leaving-core.md`
 * shows, pulled out of the page at run time: the one `ts check` fence whose first line is the marker. The alias list alone is not enough: Node loads the
 * package outside Vite and rejects `#gwen/system`.
 * The dependency source is `fixtures/neighbour-guide/renderer-core/`, copied into the temp
 * project's `node_modules` and removed in `finally`, with the project.
 */

import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startVitest } from "vitest/node";
import { describe, expect, it } from "vitest";

const GUIDE = "docs/kit/leaving-core.md";
const MARKER = "// vitest.config.ts";
const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const viteDir = fileURLToPath(new URL("../", import.meta.url));
const coreDir = fileURLToPath(new URL("../../core", import.meta.url));
const fixture = fileURLToPath(new URL("./fixtures/neighbour-guide/renderer-core", import.meta.url));

const ALIAS_ONLY_CONFIG = `import { defineConfig } from "vitest/config";
import { engineEntryAliases } from "@gwenjs/vite";

export default defineConfig({ resolve: { alias: engineEntryAliases() } });
`;

const TEST_FILE = `import { expect, it } from "vitest";
import { engineEntry } from "@gwenjs/renderer-core";

it("loads the dependency", () => {
  expect(engineEntry).toBe("function");
});
`;

/** The vitest-config fence of the English guide, found by its first line. */
function guideConfig(): string {
  const path = join(repoRoot, GUIDE);
  expect(existsSync(path), `${GUIDE} exists`).toBe(true);
  const fences = [...readFileSync(path, "utf8").matchAll(/^```ts check\n([\s\S]*?)\n```$/gm)];
  const hits = fences.map((match) => match[1] ?? "").filter((code) => code.startsWith(MARKER));
  expect(hits.length, `one fence of ${GUIDE} starts with ${MARKER}`).toBe(1);
  return `${hits[0] ?? ""}\n`;
}

function openProject(config: string): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-neighbour-guide-")));
  const modules = join(root, "node_modules");
  mkdirSync(join(modules, "@gwenjs"), { recursive: true });
  writeFileSync(join(root, "package.json"), '{"name":"project","private":true,"type":"module"}');
  writeFileSync(join(root, "vitest.config.ts"), config);
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "src", "loads.test.ts"), TEST_FILE);
  cpSync(fixture, join(modules, "@gwenjs", "renderer-core"), { recursive: true });
  symlinkSync(coreDir, join(modules, "@gwenjs", "core"), "dir");
  symlinkSync(viteDir, join(modules, "@gwenjs", "vite"), "dir");
  symlinkSync(
    realpathSync(join(viteDir, "node_modules", "vitest")),
    join(modules, "vitest"),
    "dir",
  );
  return root;
}

/** Run the project's vitest config once. The messages are the errors of the file and its tests. */
async function runProject(root: string): Promise<{ passed: boolean; errors: string[] }> {
  const vitest = await startVitest(
    "test",
    [],
    { root, config: join(root, "vitest.config.ts"), watch: false, reporters: [{}] },
    { server: { host: "127.0.0.1" } },
  );
  try {
    const files = vitest.state.getFiles();
    const errors = files.flatMap((file) => [
      ...(file.result?.errors ?? []).map((error) => error.message),
      ...file.tasks.flatMap((task) => (task.result?.errors ?? []).map((error) => error.message)),
    ]);
    return { passed: files.length > 0 && errors.length === 0, errors };
  } finally {
    await vitest.close();
  }
}

describe("a vitest config of the neighbour guide", () => {
  it("a vitest config from the guide loads a dependency importing #gwen/system", async () => {
    const config = guideConfig();

    const aliasOnly = openProject(ALIAS_ONLY_CONFIG);
    try {
      const failed = await runProject(aliasOnly);
      expect(failed.passed, "the alias list alone loads the dependency").toBe(false);
      expect(failed.errors.join("\n")).toContain(
        'Package import specifier "#gwen/system" is not defined',
      );
    } finally {
      rmSync(aliasOnly, { recursive: true, force: true });
    }

    const guided = openProject(config);
    try {
      const loaded = await runProject(guided);
      expect(loaded.errors).toEqual([]);
      expect(loaded.passed).toBe(true);
    } finally {
      rmSync(guided, { recursive: true, force: true });
    }
  }, 60_000);
});
