/**
 * Temp projects of `layer-inline-output.test.ts`: `<parent>/.tmp-layer-inline-<pid>-XXXXXX`.
 * A worker that gets SIGINT or SIGTERM, or exits because the main process is gone,
 * removes the projects it still holds. A project of a pid that is gone (SIGKILL) is swept at the
 * first call of the file.
 */

import { mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";

const PREFIX = ".tmp-layer-inline-";
const PID_NAME = /^\.tmp-layer-inline-(\d+)-/;

const held = new Set<string>();
let ready = false;

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return !(error instanceof Error && "code" in error && error.code === "ESRCH");
  }
}

function sweepDeadPids(parent: string): void {
  for (const name of readdirSync(parent)) {
    const match = PID_NAME.exec(name);
    if (match === null || isAlive(Number(match[1]))) continue;
    rmSync(join(parent, name), { recursive: true, force: true });
  }
}

function releaseAll(): void {
  for (const dir of held) rmSync(dir, { recursive: true, force: true });
  held.clear();
}

/** A signal removes the held projects, then ends the process as it would have; `exit` removes them too. */
function installHandlers(): void {
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    const onSignal = (): void => {
      releaseAll();
      process.off(signal, onSignal);
      process.kill(process.pid, signal);
    };
    process.on(signal, onSignal);
  }
  // Vitest's own `disconnect` listener calls `process.exit` first, so a `disconnect` listener of
  // ours never runs when the main process is gone; `exit` still does, and `rmSync` is sync.
  process.on("exit", releaseAll);
}

/** A new temp project dir under `parent`; give it back with `removeTempProject`. */
export function makeTempProject(parent: string): string {
  if (!ready) {
    ready = true;
    sweepDeadPids(parent);
    installHandlers();
  }
  const dir = realpathSync(mkdtempSync(join(parent, `${PREFIX}${process.pid}-`)));
  held.add(dir);
  return dir;
}

export function removeTempProject(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
  held.delete(dir);
}
