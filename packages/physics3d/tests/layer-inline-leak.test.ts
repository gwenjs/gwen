/**
 * The temp projects of `layer-inline-output.test.ts` must not outlive an interrupted run.
 * Each case spawns the real `vitest run` of that file in this package, as CI or a developer does.
 */

import { type ChildProcess, execFileSync, spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const packageDir = join(here, "..");
const vitestEntry = join(packageDir, "node_modules", "vitest", "vitest.mjs");
const PREFIX = ".tmp-layer-inline-";
const PID_NAME = /^\.tmp-layer-inline-(\d+)-/;
const LOCK_FILE = join(packageDir, ".layer-inline-leak.lock");
const OUTPUT_TEST = "tests/layer-inline-output.test.ts";
const CASE_TIMEOUT_MS = 90_000;
const WAIT_MS = 45_000;

/** The spawned run gets no Vitest or Git variable of the worker that spawns it. */
function childEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith("VITEST") || key.startsWith("GIT_")) continue;
    env[key] = value;
  }
  return env;
}

function listProjects(): string[] {
  return readdirSync(packageDir).filter((name) => name.startsWith(PREFIX));
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return !(error instanceof Error && "code" in error && error.code === "ESRCH");
  }
}

function childrenOf(pid: number): number[] {
  try {
    const out = execFileSync("pgrep", ["-P", String(pid)], { encoding: "utf8" });
    return out
      .split("\n")
      .filter((line) => line !== "")
      .map(Number);
  } catch {
    // pgrep exits 1 when the process has no child.
    return [];
  }
}

function hasExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

async function until(condition: () => boolean, what: string, stepMs = 25): Promise<void> {
  const deadline = Date.now() + WAIT_MS;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise<void>((resolve) => setTimeout(resolve, stepMs));
  }
}

/**
 * The dev and prod projects run this file at the same time. Their spawned runs would see and
 * remove each other's temp projects (names without a pid), so one run at a time holds the lock.
 */
async function withRunLock(run: () => Promise<void>): Promise<void> {
  const deadline = Date.now() + 2 * WAIT_MS;
  for (;;) {
    try {
      writeFileSync(LOCK_FILE, String(process.pid), { flag: "wx" });
      break;
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
      const holder = Number(readFileSync(LOCK_FILE, "utf8"));
      if (!isAlive(holder)) {
        rmSync(LOCK_FILE, { force: true });
        continue;
      }
      if (Date.now() > deadline) throw new Error("timed out waiting for the run lock");
      await new Promise<void>((resolve) => setTimeout(resolve, 50));
    }
  }
  try {
    await run();
  } finally {
    unlinkSync(LOCK_FILE);
  }
}

/** Runs the output test file and resolves with its exit code once it has ended. */
async function runOutputTest(): Promise<number | null> {
  const child = spawn(process.execPath, [vitestEntry, "run", OUTPUT_TEST], {
    cwd: packageDir,
    env: childEnv(),
    stdio: "ignore",
  });
  try {
    await until(() => hasExited(child), "the vitest run to end");
    return child.exitCode;
  } finally {
    if (!hasExited(child)) child.kill("SIGKILL");
  }
}

describe("layer-inline temp projects of the physics3d package", () => {
  it(
    "leaves no temp project after the run is interrupted by SIGINT",
    () =>
      withRunLock(async () => {
        const before = new Set(listProjects());
        const workers = new Set<number>();
        // A dir of this run: a name without a pid (old naming), or one made by a worker of the run.
        // Dirs of other live pids (a sibling run of the suite) are not ours.
        const isOurs = (name: string): boolean => {
          if (before.has(name)) return false;
          const match = PID_NAME.exec(name);
          return match === null || workers.has(Number(match[1]));
        };
        const child = spawn(process.execPath, [vitestEntry, "run", OUTPUT_TEST], {
          cwd: packageDir,
          env: childEnv(),
          stdio: "ignore",
        });
        const refreshWorkers = (): void => {
          if (child.pid === undefined) return;
          for (const pid of childrenOf(child.pid)) workers.add(pid);
        };
        const seen = new Set<string>();
        try {
          let ticks = 0;
          // Poll fast: a project can live a few tens of ms, and the interrupt must land while it exists.
          await until(
            () => {
              if (hasExited(child)) throw new Error("the run ended before it made a temp project");
              ticks += 1;
              if (ticks % 25 === 1) refreshWorkers();
              if (listProjects().some((name) => !before.has(name))) refreshWorkers();
              for (const name of listProjects()) if (isOurs(name)) seen.add(name);
              return seen.size > 0;
            },
            "a temp project of the run",
            1,
          );
          child.kill("SIGINT");
          await until(() => hasExited(child), "the interrupted run to end");
          await until(() => [...workers].every((pid) => !isAlive(pid)), "the workers to end");
          for (const name of listProjects()) if (isOurs(name)) seen.add(name);
        } finally {
          if (!hasExited(child)) child.kill("SIGKILL");
          for (const pid of workers) {
            if (isAlive(pid)) process.kill(pid, "SIGKILL");
          }
          for (const name of listProjects()) {
            if (isOurs(name)) rmSync(join(packageDir, name), { recursive: true, force: true });
          }
        }
        // (1) the run made a project, (2) each is named after the worker that made it, (3) none is left.
        const names = [...seen];
        expect(names.length).toBeGreaterThan(0);
        expect(names.filter((name) => PID_NAME.exec(name) === null)).toEqual([]);
        expect(names.filter((name) => existsSync(join(packageDir, name)))).toEqual([]);
      }),
    CASE_TIMEOUT_MS,
  );

  it(
    "sweeps temp projects of dead pids and keeps those of live pids",
    () =>
      withRunLock(async () => {
        const dead = spawnSync(process.execPath, ["-e", ""]);
        if (dead.pid === undefined) throw new Error("the helper process has no pid");
        const stale = join(packageDir, `${PREFIX}${dead.pid}-stale`);
        const live = join(packageDir, `${PREFIX}${process.pid}-live`);
        let exitCode: number | null = null;
        let staleLeft = true;
        let liveLeft = false;
        try {
          for (const dir of [stale, live]) {
            mkdirSync(dir);
            writeFileSync(join(dir, "marker.txt"), "planted\n");
          }
          exitCode = await runOutputTest();
          staleLeft = existsSync(stale);
          liveLeft = existsSync(live);
        } finally {
          for (const dir of [stale, live]) rmSync(dir, { recursive: true, force: true });
        }
        expect({ exitCode, staleLeft, liveLeft }).toEqual({
          exitCode: 0,
          staleLeft: false,
          liveLeft: true,
        });
      }),
    CASE_TIMEOUT_MS,
  );
});
