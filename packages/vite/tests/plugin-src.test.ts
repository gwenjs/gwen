/** A relative `src` of a plugin, as the import the entry writes (#2125). */
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { pluginSrc } from "../src/plugin-src.js";

const rooted = (src: string): string => pluginSrc(src, "/game", path.posix);

describe("pluginSrc", () => {
  it("a relative src is rooted, others unchanged", () => {
    expect(rooted("./src/own/score")).toBe("/src/own/score");
    expect(rooted("./src/own/../plugins/score.ts")).toBe("/src/plugins/score.ts");
    expect(rooted("../game/src/x")).toBe("/src/x");
    // The default `paths` is the one of the machine.
    expect(pluginSrc("./src/x", path.resolve("game"))).toBe("/src/x");

    const others = ["", "/src/x", "/x", "my-kit", "my-kit/plugin", "@scope/kit/plugin"];
    for (const src of [...others, "src/plugins/score", ".hidden", "..hidden/x"]) {
      expect(rooted(src)).toBe(src);
    }
  });

  it("outside or Windows paths keep forward slashes", () => {
    expect(rooted("../shared/x")).toBe("/shared/x");
    // A folder beside the root, whose name starts like the root.
    expect(rooted("../game-2/x")).toBe("/game-2/x");
    expect(pluginSrc("../shared/x", "/work/game", path.posix)).toBe("/work/shared/x");
    // Inside the root: only the folder above it is outside, not a name that starts with `..`.
    expect(rooted("./..cache/x")).toBe("/..cache/x");

    const win = (src: string): string => pluginSrc(src, "C:\\work\\game", path.win32);
    expect(win("./src/own/x")).toBe("/src/own/x");
    expect(win("../game-2/x")).toBe("C:/work/game-2/x");
    expect(win("my-kit/plugin")).toBe("my-kit/plugin");
  });
});
