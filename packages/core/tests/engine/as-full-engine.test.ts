import { describe, expect, it } from "vitest";
import type { GwenEngine } from "../../src/engine/types/engine";
import { asFullEngine } from "../../src/engine/engine-local";
import { createEngine } from "../../src/node";

describe("asFullEngine", () => {
  it("hands a plugin the same engine object typed as the full engine", async () => {
    const engine = await createEngine();
    try {
      let received: unknown;
      let narrowed: GwenEngine | undefined;
      await engine.use({
        name: "as-full-engine-probe",
        setup(base) {
          received = base;
          narrowed = asFullEngine(base);
        },
      });
      expect(narrowed).toBe(received);
      expect(narrowed).toBeDefined();
      expect(narrowed?.frameCount).toBe(engine.frameCount);
    } finally {
      await engine.stop();
    }
  });
});
