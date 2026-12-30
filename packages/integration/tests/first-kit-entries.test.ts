/**
 * @file The entries of the kit of the page "Writing a kit": real production builds of a game that
 * uses nothing of the optional package, with that package absent from disk. Needs `pnpm build:ts`.
 */
import { unlinkSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { buildGame, builtKit, hasFixture, linkedGame, removeFolders } from "./first-kit-setup.ts";

/** The optional peer of the kit, which only its shake entry imports. */
const OPTIONAL = "@gwenjs/camera-core";

afterEach(removeFolders);

/** Take the optional package off the disk, for the kit and so for every game that links it. */
function remove(kit: string): void {
  unlinkSync(path.join(kit, "node_modules", OPTIONAL));
}

describe("the entries of the first kit", { timeout: 240_000 }, () => {
  it("split entries build without the optional package", () => {
    expect(hasFixture("kit/src/shake.ts"), "the split entry of the fixture").toBe(true);
    const kit = builtKit();
    const game = linkedGame(kit, true);
    remove(kit);

    const built = buildGame(game);

    expect(built.status, built.output).toBe(0);
  });

  it("one barrel breaks the build and names the package", () => {
    expect(hasFixture("barrel/all.ts"), "the barrel of the fixture").toBe(true);
    const kit = builtKit(true);
    // The control: with its package on disk, the same barrel builds.
    const whole = buildGame(linkedGame(kit, true));
    expect(whole.status, whole.output).toBe(0);
    const game = linkedGame(kit, true);
    remove(kit);

    const built = buildGame(game);

    expect(built.status, built.output).not.toBe(0);
    expect(built.output).toContain(OPTIONAL);
  });
});
