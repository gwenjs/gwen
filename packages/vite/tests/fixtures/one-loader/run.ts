/**
 * Runs one job of `one-loader.test.ts` in a plain Node process: under Vitest an `import()` is
 * Vite's, which reads every file and would hide the defect.
 */

import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REGISTER = new URL("register.mjs", import.meta.url).href;
const CHILD = fileURLToPath(new URL("child.mjs", import.meta.url));

export interface Told {
  readonly name?: string;
  readonly code?: string | null;
  readonly message: string;
  readonly stack?: string;
  readonly cause?: Told | null;
}

export interface Result {
  readonly ok: boolean;
  readonly error?: Told;
  /** The code of a build. */
  readonly code?: string;
  /** The code of a process that died, and what it wrote. */
  readonly died?: { readonly code: unknown; readonly stderr: string };
  readonly loads?: readonly {
    readonly ok: boolean;
    readonly error?: Told;
    readonly config?: { readonly engine?: { readonly maxEntities?: number } };
  }[];
}

export type Job =
  | { readonly run: "build"; readonly mayDie?: true }
  | { readonly run: "load"; readonly loads: readonly { readonly fresh?: boolean }[] }
  | {
      readonly run: "dev";
      readonly restart?: "fresh" | "config-file";
      readonly steps?: readonly Readonly<Record<string, string>>[];
    };

/** Runs `job` on the game at `root` in a Node process. Each run starts an empty log. */
export async function run(root: string, job: Job): Promise<Result> {
  const log = join(root, "../kits.log");
  writeFileSync(log, "");
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !key.startsWith("VITEST") && key !== "NODE_ENV" && key !== "NODE_OPTIONS",
    ),
  );
  const child = spawn(
    process.execPath,
    ["--import", REGISTER, CHILD, JSON.stringify({ ...job, root })],
    {
      cwd: root,
      env: { ...env, GWEN_DEV: String(__GWEN_DEV__), LOG: log, ASKED: join(root, "../asked.log") },
    },
  );
  let out = "";
  let err = "";
  child.stdout.on("data", (chunk: Buffer) => (out += String(chunk)));
  child.stderr.on("data", (chunk: Buffer) => (err += String(chunk)));
  const code = await new Promise((done) => child.on("close", done));
  const last = out.trim().split("\n").at(-1) ?? "";
  if ("mayDie" in job && code !== 0) return { ok: false, died: { code, stderr: err } };
  if (!last.startsWith("{")) throw new Error(`The child said nothing.\n${out}\n${err}`);
  return JSON.parse(last) as Result;
}
