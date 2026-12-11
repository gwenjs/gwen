/** The registries touch `@gwenjs/core` on first use, not at load: a test may mock core as an empty module. */

import { describe, expect, it, vi } from "vitest";

/** Each `createEngineLocal` call of the mocked core. */
const created: string[] = [];

vi.mock("@gwenjs/core", () => ({
  createEngineLocal: () => {
    created.push("createEngineLocal");
    return { get: () => undefined, peek: () => undefined };
  },
  useEngine: () => undefined,
}));

describe("physics-core load", () => {
  it("registries create no engine local at module load", async () => {
    await import("../src/registries.js");
    expect(created).toEqual([]);
  });
});
