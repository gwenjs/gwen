/**
 * `loadRawGwenConfig(cwd, { fresh: true })` re-reads `gwen.config.ts` and a module it imports.
 * A later call without `fresh` still returns the first value the native loader cached.
 */

import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GwenConfigLoadError, loadRawGwenConfig } from "../src/config-loader.js";

async function withRoots(run: (left: string, right: string) => Promise<void>): Promise<void> {
  const left = realpathSync(mkdtempSync(join(tmpdir(), "gwen-fresh-")));
  const right = realpathSync(mkdtempSync(join(tmpdir(), "gwen-fresh-")));
  try {
    await run(left, right);
  } finally {
    rmSync(left, { recursive: true, force: true });
    rmSync(right, { recursive: true, force: true });
  }
}

function writeConfig(root: string, maxEntities: number): void {
  writeFileSync(
    join(root, "gwen.config.ts"),
    `export default { engine: { maxEntities: ${maxEntities} } };\n`,
  );
}

function writeShared(root: string, max: number): void {
  writeFileSync(join(root, "shared.ts"), `export const max = ${max};\n`);
  writeFileSync(
    join(root, "gwen.config.ts"),
    'import { max } from "./shared.ts";\nexport default { engine: { maxEntities: max } };\n',
  );
}

describe("loadRawGwenConfig fresh", () => {
  it("fresh: true reads a changed config file again", async () => {
    await withRoots(async (left, right) => {
      writeConfig(left, 1000);
      writeConfig(right, 1000);
      expect((await loadRawGwenConfig(left)).config.engine?.maxEntities).toBe(1000);
      expect((await loadRawGwenConfig(right)).config.engine?.maxEntities).toBe(1000);
      writeConfig(left, 2000);
      writeConfig(right, 3000);
      expect((await loadRawGwenConfig(left, { fresh: true })).config.engine?.maxEntities).toBe(
        2000,
      );
      expect((await loadRawGwenConfig(right, { fresh: true })).config.engine?.maxEntities).toBe(
        3000,
      );
      // The native loader still holds the first evaluation. Always-fresh would return 2000 and 3000.
      expect((await loadRawGwenConfig(left)).config.engine?.maxEntities).toBe(1000);
      expect((await loadRawGwenConfig(right)).config.engine?.maxEntities).toBe(1000);
    });
  });

  it("fresh: true reads a changed import of the config file again", async () => {
    await withRoots(async (left, right) => {
      writeShared(left, 1000);
      writeShared(right, 1500);
      expect((await loadRawGwenConfig(left)).config.engine?.maxEntities).toBe(1000);
      expect((await loadRawGwenConfig(right)).config.engine?.maxEntities).toBe(1500);
      writeShared(left, 2000);
      writeShared(right, 2500);
      expect((await loadRawGwenConfig(left, { fresh: true })).config.engine?.maxEntities).toBe(
        2000,
      );
      expect((await loadRawGwenConfig(right, { fresh: true })).config.engine?.maxEntities).toBe(
        2500,
      );
      // A second fresh read uses a new jiti. The first one still re-reads when the
      // process cache is empty; this one stays on the previous value if moduleCache stays on.
      writeShared(left, 3000);
      writeShared(right, 3500);
      expect((await loadRawGwenConfig(left, { fresh: true })).config.engine?.maxEntities).toBe(
        3000,
      );
      expect((await loadRawGwenConfig(right, { fresh: true })).config.engine?.maxEntities).toBe(
        3500,
      );
    });
  });

  it("fresh: true on a named-only config is APP:CONFIG_LOAD_FAILED", async () => {
    await withRoots(async (left) => {
      writeFileSync(join(left, "gwen.config.ts"), "export const engine = { maxEntities: 10 };\n");
      const caught: unknown = await loadRawGwenConfig(left, { fresh: true }).catch(
        (err: unknown) => err,
      );
      expect(caught).toBeInstanceOf(GwenConfigLoadError);
      if (!(caught instanceof GwenConfigLoadError)) return;
      expect(caught.code).toBe("APP:CONFIG_LOAD_FAILED");
    });
  });
});
