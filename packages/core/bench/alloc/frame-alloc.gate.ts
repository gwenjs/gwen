import { expect, test } from "vitest";

import thresholdsFile from "../alloc-thresholds.json" with { type: "json" };
import { evaluateAllocGate, parseAllocThresholds } from "./evaluate-alloc-gate";
import { readAllocSink } from "./scenarios";
import { eachAllocPath, measurePath, runningNodeMajor } from "./run-path";

const thresholds = parseAllocThresholds(thresholdsFile);

test("every alloc path stays within its recorded threshold", async () => {
  const nodeMajor = runningNodeMajor();
  const paths = eachAllocPath(__GWEN_DEV__);
  const measured = [];
  // A production run gates two paths, so one is the first of its process, which reads about
  // 1.3 KB per frame more. It first measures one path that it drops.
  if (!__GWEN_DEV__) await measurePath("frame.empty", thresholds);
  for (const path of paths) {
    const row = await measurePath(path, thresholds);
    measured.push(row);
    // eslint-disable-next-line no-console -- the gate prints each measured path
    console.log(`[ALLOC SAMPLE] ${JSON.stringify(row)}`);
  }
  const report = evaluateAllocGate(measured, thresholds, nodeMajor, paths);
  // eslint-disable-next-line no-console -- the gate prints the pass/fail report
  console.log(`[ALLOC REPORT] ${JSON.stringify(report)}`);
  expect(readAllocSink()).toEqual(expect.any(Number));
  expect(report.verdict).toBe("pass");
});
