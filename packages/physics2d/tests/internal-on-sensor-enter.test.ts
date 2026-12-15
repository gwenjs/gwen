/**
 * The 2D internal entry exposes `onSensorEnter`, the same function as the public index, and the snapshot lists it.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createEntityId, type EntityId } from "@gwenjs/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { GwenEngine } from "#gwen/core";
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

describe("physics2d internal entry: onSensorEnter", () => {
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
    expect(typeof entry.onSensorEnter).toBe("function");
    expect(entry.onSensorEnter).toBe(publicIndex.onSensorEnter);
  });

  it("onSensorEnter handler receives the entity from the internal _dispatchSensorEnter", () => {
    const first: EntityId[] = [];
    const second: EntityId[] = [];
    const offFirst = entry.onSensorEnter(5, (id) => first.push(id));
    entry.onSensorEnter(7, (id) => second.push(id));
    const a = createEntityId(42, 0);
    const b = createEntityId(43, 0);
    const c = createEntityId(44, 0);
    entry._dispatchSensorEnter(5, a);
    entry._dispatchSensorEnter(7, b);
    offFirst();
    entry._dispatchSensorEnter(5, c);
    expect({ first, second }).toEqual({ first: [a], second: [b] });
  });

  it("the snapshot lists onSensorEnter under ./internal and .", () => {
    expect(snapshotNames("./internal", "values")).toContain("onSensorEnter");
    expect(snapshotNames(".", "values")).toContain("onSensorEnter");
  });
});
