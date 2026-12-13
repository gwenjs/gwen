import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveGwenConfig, type ResolvedGwenConfig } from "@gwenjs/app/resolve";

/**
 * Resolves a JSON config through the public `resolveGwenConfig`: the config is written to a
 * temporary `gwen.config.ts`, loaded and resolved, and the folder is removed.
 */
export async function resolveConfigOf(user: object): Promise<ResolvedGwenConfig> {
  const dir = mkdtempSync(join(tmpdir(), "gwen-resolve-config-"));
  try {
    writeFileSync(join(dir, "gwen.config.ts"), `export default ${JSON.stringify(user)};\n`);
    return await resolveGwenConfig(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
