/**
 * Which engine each alloc measure of `pnpm test:alloc` runs on, read from what Vitest resolves
 * for `vitest.alloc.config.ts` and from the gate files on disk.
 */
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createVitest } from "vitest/node";
import { describe, expect, it } from "vitest";

import { ALLOC_PATH_NAMES } from "../../bench/alloc/evaluate-alloc-gate";

const root = fileURLToPath(new URL("../..", import.meta.url));

/** The gate that runs on both engines, each with its own paths. */
const FRAME_GATE = "bench/alloc/frame-alloc.gate.ts";
const MEASURE_TEST = "tests/alloc-gate/measure.test.ts";
/** The only measures of the production engine. Written here, not read from the run's own list. */
const PRODUCTION = [
  "bench/alloc/pool-pose-3d.gate.ts",
  "pool.cycle.init.patch",
  "pool.cycle.init.row",
];

/** One Vitest project of the alloc run, as resolved. */
interface AllocEngine {
  dev: unknown;
  files: string[];
  pool: string;
  execArgv: string[];
  maxWorkers: unknown;
  testTimeout: number;
}

async function allocEngines(): Promise<AllocEngine[]> {
  // The variable beats `fileParallelism`: the run is read as CI resolves it, without it.
  const workers = process.env["VITEST_MAX_WORKERS"];
  delete process.env["VITEST_MAX_WORKERS"];
  try {
    const vitest = await createVitest("test", {
      root,
      config: path.join(root, "vitest.alloc.config.ts"),
      watch: false,
    });
    try {
      const specs = await vitest.globTestSpecifications();
      return vitest.projects.map((project) => ({
        dev: project.config.defines["__GWEN_DEV__"],
        files: specs
          .filter((spec) => spec.project === project)
          .map((spec) => path.relative(root, spec.moduleId).split(path.sep).join("/")),
        pool: project.config.pool,
        execArgv: project.config.execArgv,
        maxWorkers: project.config.maxWorkers,
        testTimeout: project.config.testTimeout,
      }));
    } finally {
      await vitest.close();
    }
  } finally {
    if (workers !== undefined) process.env["VITEST_MAX_WORKERS"] = workers;
  }
}

function gateFiles(): string[] {
  return readdirSync(path.join(root, "bench/alloc"), { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".gate.ts"))
    .map((file) => `bench/alloc/${file.split(path.sep).join("/")}`);
}

function on(measure: string, dev: unknown): string {
  return `${measure} on ${dev === true ? "dev" : "production"}`;
}

describe("alloc run", () => {
  it("only three exceptions run on production", { timeout: 60_000 }, async () => {
    const engines = await allocEngines();
    const production = engines.filter((engine) => engine.dev === false);
    expect(production.flatMap((engine) => engine.files).toSorted()).toEqual([
      FRAME_GATE,
      "bench/alloc/pool-pose-3d.gate.ts",
    ]);

    const { pathsFor } = await import("../../bench/alloc/engine-mode");
    const measured = engines.flatMap((engine) =>
      engine.files.flatMap((file) =>
        file === FRAME_GATE
          ? pathsFor(engine.dev === true).map((name) => on(name, engine.dev))
          : [on(file, engine.dev)],
      ),
    );
    const all = [
      ...ALLOC_PATH_NAMES,
      ...gateFiles().filter((file) => file !== FRAME_GATE),
      MEASURE_TEST,
    ];
    // Sorted and compared whole: a measure run twice, or on the other engine, is a difference.
    expect(measured.toSorted()).toEqual(
      all.map((measure) => on(measure, !PRODUCTION.includes(measure))).toSorted(),
    );
  });

  it("both engines keep the run settings", { timeout: 60_000 }, async () => {
    const engines = await allocEngines();
    const settings = {
      pool: "forks",
      execArgv: ["--expose-gc", "--max-semi-space-size=64"],
      maxWorkers: 1,
      testTimeout: 300_000,
    };
    expect(engines.map(({ files: _files, ...rest }) => rest)).toEqual([
      { dev: true, ...settings },
      { dev: false, ...settings },
    ]);
  });
});
