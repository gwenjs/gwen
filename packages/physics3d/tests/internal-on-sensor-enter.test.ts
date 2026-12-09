/**
 * The 3D internal entry exposes `onSensorEnter`, the same function as the public index, and the snapshot lists it.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { GwenEngine } from "@gwenjs/core";
import { createEngine } from "@gwenjs/core/node";
import * as entry from "../src/internal";
import * as publicIndex from "../src/index";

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

describe("physics3d internal entry: onSensorEnter", () => {
  let engine: GwenEngine;

  beforeEach(async () => {
    engine = await createEngine();
    engine.activate();
  });

  afterEach(async () => {
    engine.deactivate();
    await engine.stop();
  });

  it("internal exports the onSensorEnter of the public index", () => {
    const fromEntry: unknown = Reflect.get(entry, "onSensorEnter");
    expect(typeof fromEntry).toBe("function");
    expect(fromEntry).toBe(publicIndex.onSensorEnter);
  });

  it("onSensorEnter handler receives the entity from the internal _dispatchSensorEnter", () => {
    const first: bigint[] = [];
    const second: bigint[] = [];
    const subscribe: unknown = Reflect.get(entry, "onSensorEnter");
    let offFirst: unknown;
    if (typeof subscribe === "function") {
      offFirst = Reflect.apply(subscribe, undefined, [5, (id: bigint) => first.push(id)]);
      Reflect.apply(subscribe, undefined, [7, (id: bigint) => second.push(id)]);
    }
    const dispatch: unknown = Reflect.get(entry, "_dispatchSensorEnter");
    if (typeof dispatch === "function") {
      Reflect.apply(dispatch, undefined, [5, 42n]);
      Reflect.apply(dispatch, undefined, [7, 43n]);
      if (typeof offFirst === "function") Reflect.apply(offFirst, undefined, []);
      Reflect.apply(dispatch, undefined, [5, 44n]);
    }
    expect({ first, second }).toEqual({ first: [42n], second: [43n] });
  });

  it("the snapshot lists onSensorEnter under ./internal and .", () => {
    expect(snapshotNames("./internal", "values")).toContain("onSensorEnter");
    expect(snapshotNames(".", "values")).toContain("onSensorEnter");
  });
});
