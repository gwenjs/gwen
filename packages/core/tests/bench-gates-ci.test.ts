/**
 * The job Benchmarks runs the gates of `packages/core/bench/`, and no unit test.
 * The commands are the `run:` lines of `ci.yml`, and Vitest says what each one collects.
 */
import { execFile } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as perf from "../bench/perf";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const CORE = "packages/core";
/** Each test starts several Vitest processes. */
const TIMEOUT = 300_000;

interface VitestCommand {
  cwd: string;
  env: Record<string, string>;
  args: string[];
}

interface Collected {
  /** Relative to the root of the tree, with `/`. */
  file: string;
  project: string;
}

interface Manifest {
  name?: string;
  scripts?: Record<string, string>;
}

function manifest(dir: string): Manifest {
  return JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));
}

function packageDirs(root: string): string[] {
  return readdirSync(path.join(root, "packages"))
    .map((name) => path.join(root, "packages", name))
    .filter((dir) => existsSync(path.join(dir, "package.json")));
}

/** The steps of the job Benchmarks that run a command. */
function benchSteps(): { name: string; run: string }[] {
  const yaml = readFileSync(path.join(REPO, ".github/workflows/ci.yml"), "utf8");
  const job = /\n {2}bench:\n([\s\S]*?)(?=\n {2}\S|$)/.exec(yaml)?.[1] ?? "";
  return job.split(/\n {6}- /).flatMap((step) => {
    const run = /(?:^|\n) *run: (.*)/.exec(step)?.[1];
    if (run === undefined) return [];
    if (/^[|>]/.test(run)) throw new Error(`a block \`run:\` is not read:\n${step}`);
    return [{ name: /^name: (.*)/.exec(step)?.[1] ?? "", run }];
  });
}

/** The Vitest commands a shell line runs, through `&&` chains and pnpm scripts. */
function expand(root: string, cwd: string, line: string, env = {}): VitestCommand[] {
  return line.split("&&").flatMap((segment) => {
    if (/[;|&<>`]|\$\(/.test(segment)) throw new Error(`shell syntax not expanded: ${line}`);
    const words = segment.match(/'[^']*'|"[^"]*"|\S+/g) ?? [];
    return invoke(
      root,
      cwd,
      words.map((word) => word.replace(/^(['"])(.*)\1$/, "$2")),
      env,
    );
  });
}

function invoke(
  root: string,
  cwd: string,
  words: string[],
  env: Record<string, string>,
): VitestCommand[] {
  const [bin = "", ...args] = words;
  if (/^\w+=/.test(bin)) {
    const [name = "", ...value] = bin.split("=");
    return invoke(root, cwd, args, { ...env, [name]: value.join("=") });
  }
  if (bin === "vitest") return [{ cwd, env, args }];
  if (bin === "pnpm") return invokePnpm(root, cwd, args, env);
  if (words.some((word) => word.includes("vitest"))) {
    throw new Error(`Vitest command not expanded: ${words.join(" ")}`);
  }
  return [];
}

function invokePnpm(
  root: string,
  cwd: string,
  args: string[],
  env: Record<string, string>,
): VitestCommand[] {
  const filters: RegExp[] = [];
  let rest = args;
  while (rest[0]?.startsWith("-")) {
    const [flag = "", value = "", ...after] = rest;
    if (flag === "--filter") {
      filters.push(new RegExp(`^${value.replaceAll("*", ".*")}$`));
      rest = after;
    } else if (flag.startsWith("--workspace-concurrency=")) rest = rest.slice(1);
    else throw new Error(`pnpm flag not expanded: ${flag}`);
  }
  const dirs =
    filters.length === 0
      ? [cwd]
      : packageDirs(root).filter((dir) =>
          filters.some((filter) => filter.test(manifest(dir).name ?? "")),
        );
  if (dirs.length === 0) throw new Error(`no package matches: pnpm ${args.join(" ")}`);
  const [first = "", ...after] = rest;
  if (first === "exec") return dirs.flatMap((dir) => invoke(root, dir, after, env));
  const [name = "", ...extra] = first === "run" ? after : rest;
  return dirs.flatMap((dir) => {
    const script = manifest(dir).scripts?.[name];
    if (script !== undefined) return expand(root, dir, [script, ...extra].join(" "), env);
    // A filtered run skips a package without the script.
    if (filters.length > 0) return [];
    throw new Error(`no script ${name} in ${dir}`);
  });
}

function node(
  cwd: string,
  args: string[],
  env: Record<string, string>,
): Promise<{ code: number; output: string }> {
  // A Vitest started from a test must not read the state of this run.
  const own = Object.entries(process.env).filter(
    ([name]) => name === "VITEST_MAX_WORKERS" || !/^(VITEST|NODE_ENV$|TEST$)/.test(name),
  );
  const options = { cwd, env: { ...Object.fromEntries(own), ...env }, maxBuffer: 64 * 1024 * 1024 };
  return new Promise((done) => {
    execFile(process.execPath, args, options, (error, stdout, stderr) => {
      const code = error === null ? 0 : typeof error.code === "number" ? error.code : 1;
      done({ code, output: `${stdout}${stderr}` });
    });
  });
}

const vitestBin = (cwd: string): string => path.join(cwd, "node_modules/vitest/vitest.mjs");

/** `vitest list` collects in test mode only, so a bench command is asked through the API. */
const BENCH_LIST = `
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
const entry = createRequire(join(process.cwd(), "package.json")).resolve("vitest/node");
const { createVitest, parseCLI } = await import(pathToFileURL(entry).href);
const [out, ...args] = process.argv.slice(1);
const { filter, options } = parseCLI(["vitest", ...args]);
const vitest = await createVitest("benchmark", { ...options, watch: false });
try {
  const specs = await vitest.globTestSpecifications(filter);
  const files = specs.map((spec) => ({ file: spec.moduleId, projectName: spec.project.name }));
  writeFileSync(out, JSON.stringify(files));
} finally {
  await vitest.close();
}
`;

async function collect(root: string, commands: VitestCommand[]): Promise<Collected[]> {
  const dir = mkdtempSync(path.join(tmpdir(), "bench-gates-list-"));
  try {
    const collected: Collected[] = [];
    for (const [index, { cwd, env, args }] of commands.entries()) {
      const out = path.join(dir, `${index}.json`);
      const [mode, ...rest] = args;
      if (mode !== "run" && mode !== "bench") {
        throw new Error(`Vitest command not listed: vitest ${args.join(" ")}`);
      }
      const argv =
        mode === "run"
          ? [vitestBin(cwd), "list", "--filesOnly", `--json=${out}`, ...rest]
          : ["--input-type=module", "-e", BENCH_LIST, "--", out, ...args];
      const { code, output } = await node(cwd, argv, env);
      if (code !== 0) throw new Error(`listing of vitest ${args.join(" ")} failed:\n${output}`);
      const files: { file: string; projectName?: string }[] = JSON.parse(readFileSync(out, "utf8"));
      for (const { file, projectName = "" } of files) {
        const relative = path.relative(realpathSync(root), file).split(path.sep).join("/");
        collected.push({ file: relative, project: projectName });
      }
    }
    return collected;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const benchCommands = (root: string): VitestCommand[] =>
  benchSteps().flatMap((step) => expand(root, root, step.run));

/** A copy of the sources, with the installed modules linked. Probes are written there only. */
function copyTree(): string {
  const tree = realpathSync(mkdtempSync(path.join(tmpdir(), "bench-gates-tree-")));
  for (const file of ["package.json", "tsconfig.base.json", "vitest.aliases.ts"]) {
    cpSync(path.join(REPO, file), path.join(tree, file));
  }
  symlinkSync(path.join(REPO, "node_modules"), path.join(tree, "node_modules"), "dir");
  for (const from of packageDirs(REPO)) {
    const to = path.join(tree, path.relative(REPO, from));
    cpSync(from, to, {
      recursive: true,
      filter: (source) =>
        path.basename(source) !== "node_modules" &&
        !["dist", "wasm", "build-tools"].includes(path.relative(from, source)),
    });
    const modules = path.join(from, "node_modules");
    if (existsSync(modules)) symlinkSync(modules, path.join(to, "node_modules"), "dir");
  }
  return tree;
}

const benchTestFiles = (tree: string): string[] =>
  readdirSync(path.join(tree, CORE, "bench"), { recursive: true, encoding: "utf8" })
    .map((file) => `${CORE}/bench/${file.split(path.sep).join("/")}`)
    .filter((file) => file.endsWith(".test.ts"))
    .sort();

function writeProbe(tree: string, file: string, body: string): void {
  const target = path.join(tree, CORE, "bench", file);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, `import { expect, test } from "vitest";\ntest("probe", () => ${body});\n`);
}

describe("the perf gates of core in CI", () => {
  it(
    "every bench test file of core is collected by a Benchmarks step and by no pnpm test",
    async () => {
      const tree = copyTree();
      try {
        writeProbe(tree, "probe-new.test.ts", "expect(1).toBe(1)");
        writeProbe(tree, "probe-nested/deep/probe.test.ts", "expect(1).toBe(1)");
        const files = benchTestFiles(tree);

        const gates = await collect(tree, benchCommands(tree));
        const projects = (file: string): string[] => {
          const found = gates.filter((entry) => entry.file === file).map((entry) => entry.project);
          return [...new Set(found)].sort();
        };
        expect(Object.fromEntries(files.map((file) => [file, projects(file)]))).toEqual(
          Object.fromEntries(
            files.map((file) => [
              file,
              // The scene frame gate has its own step, in `prod` only.
              file === `${CORE}/bench/scene-frame.test.ts` ? ["prod"] : ["dev", "prod"],
            ]),
          ),
        );

        const core = path.join(tree, CORE);
        const unit = await collect(tree, invokePnpm(tree, core, ["test"], {}));
        expect(unit.length).toBeGreaterThan(0);
        expect(unit.filter((entry) => entry.file.startsWith(`${CORE}/bench/`))).toEqual([]);
      } finally {
        rmSync(tree, { recursive: true, force: true });
      }
    },
    TIMEOUT,
  );

  it(
    "no Benchmarks step collects a file of tests or src",
    async () => {
      const collected = await collect(REPO, benchCommands(REPO));
      expect(collected.length).toBeGreaterThan(0);
      const unit = collected.filter((entry) => /^packages\/core\/(tests|src)\//.test(entry.file));
      expect(unit.map((entry) => entry.file)).toEqual([]);
    },
    TIMEOUT,
  );

  it(
    "a failing gate file fails the Core perf gates command",
    async () => {
      const tree = copyTree();
      try {
        // Only the probe stays: the other gates would add their time and their timing.
        rmSync(path.join(tree, CORE, "tests"), { recursive: true });
        for (const file of benchTestFiles(tree)) rmSync(path.join(tree, file));
        writeProbe(tree, "probe-failing.test.ts", 'expect.fail("gate probe failed on purpose")');

        const step = benchSteps().find((entry) => entry.name === "Core perf gates");
        const results: { code: number; output: string }[] = [];
        for (const { cwd, env, args } of expand(tree, tree, step?.run ?? "")) {
          results.push(await node(cwd, [vitestBin(cwd), ...args], env));
        }
        expect(results.map((result) => result.output).join("")).toContain(
          "gate probe failed on purpose",
        );
        expect(results.map((result) => result.code)).not.toContain(0);
      } finally {
        rmSync(tree, { recursive: true, force: true });
      }
    },
    TIMEOUT,
  );

  it("reportGate prints one line with name, value, limit and colour", () => {
    let printed = "";
    const write = process.stdout.write;
    process.stdout.write = (chunk: string | Uint8Array): boolean => {
      printed += String(chunk);
      return true;
    };
    try {
      perf.reportGate?.("under", 1.23456, 2);
      perf.reportGate?.("zero", 0, 0.5);
      perf.reportGate?.("at the limit", 2, 2);
      perf.reportGate?.("over", 3, 2, "<");
      perf.reportGate?.("at an inclusive limit", 1.3, 1.3, "<=");
      perf.reportGate?.("over an inclusive limit", 1.301, 1.3, "<=");
      perf.reportGate?.("no number", Number.NaN, 2);
      perf.reportGate?.("no number, inclusive", Number.NaN, 2, "<=");
    } finally {
      process.stdout.write = write;
    }
    expect(printed.split("\n")).toEqual([
      "gate under: 1.235 < 2 green",
      "gate zero: 0.000 < 0.5 green",
      "gate at the limit: 2.000 < 2 red",
      "gate over: 3.000 < 2 red",
      "gate at an inclusive limit: 1.300 <= 1.3 green",
      "gate over an inclusive limit: 1.301 <= 1.3 red",
      "gate no number: NaN < 2 red",
      "gate no number, inclusive: NaN <= 2 red",
      "",
    ]);
  });
});
