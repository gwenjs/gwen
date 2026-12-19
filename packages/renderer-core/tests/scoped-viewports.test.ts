import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

/** The injected manager and the one `useViewportManager()` gives. The flag is read at load: reload. */
async function managersWithFlag(flag: boolean): Promise<{ injected: unknown; used: unknown }> {
  vi.stubGlobal("__GWEN_SCENES__", flag);
  vi.resetModules();
  const node = await import("@gwenjs/core/node");
  const host = await import("../src/index.js");
  const engine = await node.createEngine({ maxEntities: 16 });
  try {
    await engine.use(host.RenderHostPlugin());
    const injected = engine.inject("viewportManager");
    const used = engine.run(() => host.useViewportManager());
    return { injected, used };
  } finally {
    await engine.stop();
  }
}

describe("useViewportManager and the scenes flag", () => {
  it("flag off shares the manager", async () => {
    const off = await managersWithFlag(false);
    expect(off.used).toBe(off.injected);

    const on = await managersWithFlag(true);
    expect(on.used).not.toBe(on.injected);
  });
});
