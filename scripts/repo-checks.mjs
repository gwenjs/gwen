import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

/** Commands `pnpm lint` runs before oxlint. The first non-zero status stops the list. */
export const checks = [
  "node scripts/arch-map.mjs --check",
  "node scripts/arch-check.mjs --map architecture/map.json --baseline architecture/baseline.json --root .",
  "node scripts/generated-files.mjs --marks",
  "node scripts/generated-files.mjs --check",
  "node scripts/no-reflect.mjs --check",
];

/**
 * @param {readonly string[]} commands
 * @param {string} cwd
 * @returns {number}
 */
export function runChecks(commands, cwd) {
  for (const command of commands) {
    const result = spawnSync(command, { shell: true, cwd, stdio: "inherit" });
    if ((result.status ?? 1) !== 0) return 1;
  }
  return 0;
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href)
  process.exit(runChecks(checks, process.cwd()));
