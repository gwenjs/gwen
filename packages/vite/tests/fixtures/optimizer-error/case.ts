/** Not a `*.test.ts`: only the config beside it runs this case. */

import { expect, it } from "vitest";
import { endedWhenClosed, heldBuild, openApp } from "../../isolated-server-close-app.js";

it("close waits for the optimizer build that fails", async () => {
  const build = heldBuild(() => {
    throw new Error("optimizer-error: the plugin failed");
  });
  const server = await openApp(2, build.plugin);
  try {
    await build.reached;
    expect(await endedWhenClosed(build, server.close())).toBe(true);
  } finally {
    build.release();
    await server.close();
  }
});

it("close resolves when the caller's closeBundle throws on the dependency build", async () => {
  let bundled = false;
  let arrive = (): void => {};
  const thrown = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  const server = await openApp(2, {
    name: "test:throwing-close",
    generateBundle: () => {
      bundled = true;
    },
    closeBundle: () => {
      // The dependency scan has a `closeBundle` too: it must go through.
      if (!bundled) return;
      arrive();
      throw new Error("optimizer-error: closeBundle failed");
    },
  });
  await thrown;
  await expect(server.close()).resolves.toBeUndefined();
});
