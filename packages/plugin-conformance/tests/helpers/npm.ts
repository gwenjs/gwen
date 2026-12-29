import { execFileSync } from "node:child_process";
import { accessSync, constants } from "node:fs";
import {
  chmod,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach } from "vitest";

/** One `npm pack` seen by the wrapper. */
export interface PackRun {
  /** Real path of the directory npm ran in. */
  readonly cwd: string;
  /** Entries of that directory, dot files included. */
  readonly entries: readonly string[];
  /** The tarball npm wrote, copied aside; `undefined` for a dry run or a refusal. */
  readonly tarball: string | undefined;
}

export interface CountingNpm {
  /** Run `body` with the wrapper as the `npm` of every `npm pack` it starts. */
  readonly use: <T>(body: () => Promise<T>) => Promise<T>;
  readonly runs: () => Promise<PackRun[]>;
}

/** Absolute path of the `npm` of the `PATH`. */
function realNpm(): string {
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

/** A pack command that reports as npm 12 does: an object keyed by package name, not an array. */
export function npm12Pack(): string {
  const reshape = "JSON.stringify({ pkg: require(process.argv[1])[0] })";
  return [
    `${JSON.stringify(realNpm())} "$@" > "$run/out.json"; status=$?`,
    `${JSON.stringify(process.execPath)} -p '${reshape}' "$run/out.json"`,
  ].join("\n");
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
  const text = await readFile(file, "utf8");
  return text.split("\n").filter((line) => line.length > 0);
}

/**
 * Write into `dir` an `npm` that records each `npm pack` and runs `pack` for it (by default the real
 * npm). Every other command goes to the real npm.
 */
export async function countingNpm(dir: string, pack?: string): Promise<CountingNpm> {
  const npm = JSON.stringify(realNpm());
  const script = [
    "#!/bin/sh",
    `case " $* " in *" pack "*) ;; *) exec ${npm} "$@" ;; esac`,
    `run=$(mktemp -d ${JSON.stringify(dir)}/run.XXXXXX)`,
    'pwd -P > "$run/cwd"',
    'ls -A > "$run/entries"',
    'dest=""; previous=""',
    'for arg in "$@"; do [ "$previous" = "--pack-destination" ] && dest="$arg"; previous="$arg"; done',
    pack ?? `${npm} "$@"; status=$?`,
    '[ -n "$dest" ] && cp "$dest"/*.tgz "$run/packed.tgz" 2>/dev/null',
    "exit $status",
    "",
  ].join("\n");
  await writeFile(path.join(dir, "npm"), script);
  await chmod(path.join(dir, "npm"), 0o755);
  // tinyexec, which publint can pack through, puts the directory of `process.execPath` ahead of the
  // `PATH`: where npm sits beside node, only a node of `dir` leads it to the wrapper.
  const node = path.join(dir, "node");
  await symlink(process.execPath, node);
  return {
    async use(body) {
      const { execPath } = process;
      const previous = process.env.PATH;
      process.execPath = node;
      process.env.PATH = `${dir}${path.delimiter}${previous ?? ""}`;
      try {
        return await body();
      } finally {
        process.execPath = execPath;
        process.env.PATH = previous;
      }
    },
    async runs() {
      const runs: PackRun[] = [];
      for (const name of await readdir(dir)) {
        if (!name.startsWith("run.")) continue;
        const run = path.join(dir, name);
        const packed = (await readdir(run)).includes("packed.tgz");
        runs.push({
          cwd: (await readLines(path.join(run, "cwd")))[0] ?? "",
          entries: await readLines(path.join(run, "entries")),
          tarball: packed ? path.join(run, "packed.tgz") : undefined,
        });
      }
      return runs;
    },
  };
}
