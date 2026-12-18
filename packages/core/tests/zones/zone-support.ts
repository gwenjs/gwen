/**
 * Shared by the zone tests. The zone entry is loaded at run time, so a missing entry fails the
 * assertion of the test and not the collection of the file.
 */

import { expect } from "vitest";
import type { defineZone, useZones } from "../../src/zone-entry.js";

export type DefineZone = typeof defineZone;
export type UseZones = typeof useZones;

/** The entry of the zone module, as a file next to the sources. */
export const ZONE_ENTRY_FILE = "../../src/zone-entry.js";

function isDefineZone(value: unknown): value is DefineZone {
  return typeof value === "function";
}

/** The exports of a module id, or `{}` when it does not resolve. */
export async function loadModule(id: string): Promise<Record<string, unknown>> {
  const loaded: Record<string, unknown> = await import(/* @vite-ignore */ id).catch(() => ({}));
  return loaded;
}

/** `defineZone` of a module id; the assertion fails when the module does not export it. */
export async function defineZoneOf(id: string): Promise<DefineZone> {
  const loaded = await loadModule(id);
  const found = loaded["defineZone"];
  expect(typeof found, `${id} exports defineZone`).toBe("function");
  if (!isDefineZone(found)) return expect.fail(`${id} exports no defineZone`);
  return found;
}

function isUseZones(value: unknown): value is UseZones {
  return typeof value === "function";
}

/** `useZones` of a module id; the assertion fails when the module does not export it. */
export async function useZonesOf(id: string): Promise<UseZones> {
  const loaded = await loadModule(id);
  const found = loaded["useZones"];
  expect(typeof found, `${id} exports useZones`).toBe("function");
  if (!isUseZones(found)) return expect.fail(`${id} exports no useZones`);
  return found;
}
