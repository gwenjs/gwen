/**
 * Tests @gwenjs/vite
 * A saved `optimizer` of `gwen.config.ts` on a running dev server: passed and refused restarts.
 */

import { afterEach, describe, expect, it } from "vitest";
import { KIT_MODULE_URL } from "./kit-module-url.js";
import {
  BOTH,
  game,
  hoisted,
  release,
  save,
  SKIP,
  skips,
  start,
  writeConfig,
} from "./optimizer-game.js";

afterEach(release);

/** A Vite plugin of the config that refuses the server once the config is loaded. */
const LATE_THROW = `vite: { plugins: [{ name: "x", configureServer() { throw new Error("late"); } }] }`;

/** A module whose `setup` refuses the load itself. */
const SETUP_THROW = `modules: [(await import(${JSON.stringify(KIT_MODULE_URL)})).defineGwenModule({
  meta: { name: "boom" }, setup() { throw new Error("boom"); },
})]`;

/**
 * A server on `old`, then a restart on `bad` that Vite refuses for `cause`. Gives what each
 * environment then serves and logs, for files it is first asked for after the refusal.
 */
async function afterRefused(old: string, bad: string, cause: string) {
  const root = game(old);
  // `ssr` runs `buildStart` when it is first asked, after the refusal.
  // `root` names the game: the refused configs have a Vite plugin of their own.
  const options = { watch: null, perEnvironmentStartEndDuringDev: true };
  const dev = await start(root, { root }, options);
  if (dev.server === undefined) return dev.error;
  writeConfig(root, bad);
  await dev.server.restart();
  expect(dev.logs.join("\n")).toContain(cause);
  expect(dev.logs).toContain("server restart failed");
  const read = async (environment: string) => {
    dev.logs.length = 0;
    const names = await hoisted(dev, "src/system.ts", environment);
    await hoisted(dev, "src/skipped.ts", environment);
    return { names, skips: skips(dev.logs) };
  };
  return { client: await read("client"), ssr: await read("ssr") };
}

const kept = (names: string[]) => ({ client: { names, skips: [] }, ssr: { names, skips: [] } });

describe("a saved optimizer", { timeout: 120_000 }, () => {
  it("a saved optimizer acts both ways", async () => {
    const dev = await start(game("{}"));
    expect(await hoisted(dev)).toEqual(BOTH);

    await save(dev, "{ optimizer: false }");
    expect(await hoisted(dev)).toEqual([]);

    await save(dev, "{}");
    expect(await hoisted(dev)).toEqual(BOTH);
  });

  it("config debug logs the skip line", async () => {
    const first = await start(game("{ optimizer: { debug: true } }"), undefined, { watch: null });
    await hoisted(first, "src/skipped.ts");
    expect(skips(first.logs)).toEqual(SKIP);

    const dev = await start(game("{}"));
    await hoisted(dev, "src/skipped.ts");
    expect(skips(dev.logs)).toEqual([]);
    await save(dev, "{ optimizer: { debug: true } }");
    await hoisted(dev, "src/skipped.ts");
    expect(skips(dev.logs)).toEqual(SKIP);
  });

  it("a refused restart keeps it", async () => {
    const off = "{ optimizer: false }";

    expect(await afterRefused(off, `{ ${LATE_THROW} }`, "late")).toEqual(kept([]));
    expect(await afterRefused("{}", `{ optimizer: false, ${LATE_THROW} }`, "late")).toEqual(
      kept(BOTH),
    );
    expect(
      await afterRefused("{}", `{ optimizer: { debug: true }, ${LATE_THROW} }`, "late"),
    ).toEqual(kept(BOTH));
    expect(await afterRefused(off, `{ optimizer: true, ${SETUP_THROW} }`, "boom")).toEqual(
      kept([]),
    );
  });
});
