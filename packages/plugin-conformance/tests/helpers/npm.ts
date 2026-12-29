import { execFileSync } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { chmod, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach } from "vitest";

/** One `npm pack` seen by the wrapper. */
export interface PackRun {
  /** Real path of the directory npm ran in. */
  readonly cwd: string;
  /** Entries of that directory, dot files included. */
  readonly entries: readonly string[];
  /** What `TMPDIR` held below its first level when npm started. */
  readonly nested: readonly string[];
  /** The tarball npm wrote, copied aside; `undefined` for a dry run or a refusal. */
  readonly tarball: string | undefined;
}

export interface CountingNpm {
  /** Run `body` with the wrapper first on the `PATH`. */
  readonly use: <T>(body: () => Promise<T>) => Promise<T>;
  readonly runs: () => Promise<PackRun[]>;
}

/** An `npm` that prints a pack report and leaves a tarball that is not one. */
export const JUNK_PACK = [
  'printf junk > "$dest/junk.tgz"',
  `printf '[{"filename":"junk.tgz"}]\\n'`,
  "status=0",
].join("\n");

/** Absolute path of the `npm` of the `PATH`. */
export function realNpm(): string {
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    const candidate = path.join(dir, "npm");
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Not in this directory.
    }
  }
  throw new Error("npm is not on the PATH");
}

/** `npm pack` of `root` in place, into `destination`; the path of the tarball. */
export async function packInPlace(root: string, destination: string): Promise<string> {
  execFileSync(realNpm(), ["pack", "--ignore-scripts", "--pack-destination", destination], {
    cwd: root,
    stdio: "ignore",
  });
  const tarball = (await readdir(destination)).find((name) => name.endsWith(".tgz"));
  if (tarball === undefined) throw new Error("npm pack wrote no tarball");
  return path.join(destination, tarball);
}

/** Run `body` with `name` set to `value` in the environment, then restore it. */
export async function withEnv<T>(name: string, value: string, body: () => Promise<T>): Promise<T> {
  const previous = process.env[name];
  process.env[name] = value;
  try {
    return await body();
  } finally {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  }
}

/**
 * Register an `afterEach` that removes every directory the returned opener made, and return that
 * opener.
 */
export function directoryOpener(): () => Promise<string> {
  const opened: string[] = [];
  afterEach(async () => {
    for (const dir of opened.splice(0)) await rm(dir, { recursive: true, force: true });
  });
  return async () => {
    const dir = await realpath(await mkdtemp(path.join(tmpdir(), "gwen-conformance-test-")));
    opened.push(dir);
    return dir;
  };
}

async function readLines(file: string): Promise<string[]> {
  const text = await readFile(file, "utf8").catch(() => "");
  return text.split("\n").filter((line) => line.length > 0);
}

/**
 * Write into `dir` an `npm` that records each `npm pack` and runs `pack` for it (by default the real
 * npm). Every other command goes to the real npm.
 */
export async function countingNpm(dir: string, pack?: string): Promise<CountingNpm> {
  const npm = JSON.stringify(realNpm());
  const log = JSON.stringify(dir);
  const script = [
    "#!/bin/sh",
    `case " $* " in *" pack "*) ;; *) exec ${npm} "$@" ;; esac`,
    `run=$(mktemp -d ${log}/run.XXXXXX)`,
    'pwd -P > "$run/cwd"',
    'ls -A > "$run/entries"',
    'find "$TMPDIR" -mindepth 2 -not -path "*node-compile-cache*" > "$run/nested" 2>/dev/null',
    'dest=""; previous=""',
    'for arg in "$@"; do [ "$previous" = "--pack-destination" ] && dest="$arg"; previous="$arg"; done',
    pack ?? `${npm} "$@"; status=$?`,
    '[ -n "$dest" ] && cp "$dest"/*.tgz "$run/packed.tgz" 2>/dev/null',
    "exit $status",
    "",
  ].join("\n");
  await writeFile(path.join(dir, "npm"), script);
  await chmod(path.join(dir, "npm"), 0o755);
  return {
    use: (body) =>
      withEnv("PATH", `${dir}${path.delimiter}${process.env.PATH ?? ""}`, () => body()),
    async runs() {
      const runs: PackRun[] = [];
      for (const name of await readdir(dir)) {
        if (!name.startsWith("run.")) continue;
        const run = path.join(dir, name);
        const tarball = path.join(run, "packed.tgz");
        const files = await readdir(run);
        runs.push({
          cwd: (await readLines(path.join(run, "cwd")))[0] ?? "",
          entries: await readLines(path.join(run, "entries")),
          nested: await readLines(path.join(run, "nested")),
          tarball: files.includes("packed.tgz") ? tarball : undefined,
        });
      }
      return runs;
    },
  };
}
