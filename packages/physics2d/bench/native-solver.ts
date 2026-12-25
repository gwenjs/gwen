/**
 * @module native-solver
 * Runs the Rust `bench_solver_presets` binary for `solver.test.ts` and `physics2d.gate.ts`.
 */

import { execFile } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const repoRoot = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "../../..");
const manifestPath = path.join(repoRoot, "crates/gwen-core/Cargo.toml");

/**
 * Compiles and runs the native solver bench.
 *
 * @returns The JSON text of its output. A failed `cargo` run rejects with its command and stderr.
 */
export async function runNativeSolverBench(): Promise<string> {
  const { stdout } = await promisify(execFile)(
    "cargo",
    [
      "run",
      "--quiet",
      "--manifest-path",
      manifestPath,
      "--bin",
      "bench_solver_presets",
      "--features",
      "physics2d",
      "--",
      "--json",
    ],
    { cwd: repoRoot, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  return stdout.slice(Math.max(stdout.indexOf("{"), 0));
}
