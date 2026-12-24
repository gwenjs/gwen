import { describe, expect, it } from "vitest";
import * as core from "../src/index.ts";

describe("indexedDbStorage in Node", () => {
  it("without indexedDB every call rejects", async () => {
    expect(core).toHaveProperty("indexedDbStorage");
    const storage = core.indexedDbStorage();

    const calls = [
      () => storage.read("game"),
      () => storage.write("game", "text"),
      () => storage.remove("game"),
    ];
    for (const call of calls) {
      const settled = call();
      await expect(settled).rejects.toBeInstanceOf(ReferenceError);
      await expect(settled).rejects.toThrow("indexedDB is not defined");
    }
  });
});
