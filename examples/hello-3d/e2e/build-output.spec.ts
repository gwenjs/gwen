import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { describeBuildOutput } from "../../_harness/build-output-suite";

describeBuildOutput({ example: "hello-3d", variant: "physics3d" });

const dist = path.resolve(import.meta.dirname, "../dist");

describe("hello-3d has no mesh", () => {
  it("hello-3d ships no BVH worker and no second WASM", () => {
    expect(existsSync(dist), `${dist} is absent`).toBe(true);
    const files = readdirSync(dist, { recursive: true }).map(String);
    expect(files.filter((file) => /bvh-worker-[^/]*\.js$/.test(file))).toEqual([]);
    expect(files.filter((file) => file.endsWith(".wasm"))).toHaveLength(1);
    // 91031 gzip bytes of JS before the worker could be left out.
    const report: unknown = JSON.parse(
      readFileSync(path.join(dist, "gwen-example-report.json"), "utf8"),
    );
    const jsGzip =
      typeof report === "object" && report !== null && "jsGzipBytes" in report
        ? report.jsGzipBytes
        : undefined;
    expect(jsGzip).toBeLessThanOrEqual(89531);
  });
});
