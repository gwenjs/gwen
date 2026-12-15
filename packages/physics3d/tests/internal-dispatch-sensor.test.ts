/**
 * The 3D internal entry exposes the sensor dispatch seam of `on-sensor.ts`, and the snapshot lists it.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { GwenEngine } from "#gwen/core";
import { createEngine } from "@gwenjs/core/node";
import { createEntityId } from "@gwenjs/schema";
import * as entry from "../src/internal";
import { _dispatchSensorEnter, onSensorEnter } from "../src/composables/on-sensor.js";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The names the snapshot lists under one entry key and one kind. */
function snapshotNames(entryKey: string, kind: "values" | "types"): unknown {
  const snapshot: unknown = JSON.parse(
    readFileSync(path.join(pkgRoot, "public-api.snap.json"), "utf8"),
  );
  if (!isRecord(snapshot)) return undefined;
  const section = snapshot[entryKey];
  return isRecord(section) ? section[kind] : undefined;
}

describe("physics3d internal entry: _dispatchSensorEnter", () => {
  let engine: GwenEngine;

  beforeEach(async () => {
    engine = await createEngine();
    engine.activate();
  });

  afterEach(async () => {
    engine.deactivate();
    await engine.stop();
  });

  it("internal exports the _dispatchSensorEnter of on-sensor", () => {
    expect(entry._dispatchSensorEnter).toBe(_dispatchSensorEnter);
  });

  it("onSensorEnter handler receives the entity from the internal _dispatchSensorEnter", () => {
    const first: bigint[] = [];
    const second: bigint[] = [];
    onSensorEnter(5, (id) => first.push(id));
    onSensorEnter(7, (id) => second.push(id));
    const a = createEntityId(42, 0);
    const b = createEntityId(43, 0);
    const c = createEntityId(44, 0);
    entry._dispatchSensorEnter(5, a);
    entry._dispatchSensorEnter(7, b);
    entry._dispatchSensorEnter(5, c);
    expect({ first, second }).toEqual({ first: [a, c], second: [b] });
  });

  it("the snapshot lists _dispatchSensorEnter and PathWaypoint3D", () => {
    expect(snapshotNames("./internal", "values")).toContain("_dispatchSensorEnter");
    expect(snapshotNames(".", "types")).toContain("PathWaypoint3D");
  });
});
