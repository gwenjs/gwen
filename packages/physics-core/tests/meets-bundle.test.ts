/** A game with no character holds no byte of the memory of `onMeet`, checked on `dist`. */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { describe, expect, it } from "vitest";
import { createEngine } from "@gwenjs/core/node";
import { entityIndex } from "@gwenjs/schema";
import { createMeets } from "../src/meets";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const core = path.join(pkgRoot, "dist/index.js");
/** The bundle of a game made of `lines`, with physics-core in it too. */
async function bundle(root: string, lines: readonly string[]): Promise<string> {
  const entry = path.join(root, "game.js");
  writeFileSync(entry, lines.join("\n"));
  const result = await build({
    configFile: false,
    root,
    logLevel: "silent",
    define: { __GWEN_DEV__: "false" },
    build: {
      write: false,
      minify: false,
      lib: { entry, formats: ["es"] },
      rollupOptions: { external: [/^@gwenjs\/(?!physics-core$)/, /^#gwen\//] },
    },
    resolve: { alias: [{ find: /^@gwenjs\/physics-core$/, replacement: core }] },
  });
  const outputs = Array.isArray(result) ? result : [result];
  return outputs
    .flatMap((output) => ("output" in output ? output.output : []))
    .map((chunk) => (chunk.type === "chunk" ? chunk.code : ""))
    .join("\n");
}

/** Who is called in one meeting, when the first callback adds another one. */
async function calledInOneMeeting(): Promise<string[]> {
  const engine = await createEngine({ maxEntities: 8 });
  try {
    const other = engine.createEntity();
    const ownerBySlot = new Map([[entityIndex(other), other]]);
    const meets = createMeets({ ownerBySlot, ownerChangedSinceStep: new Set() }, 8, () => null);
    const called: string[] = [];
    meets.add(() => {
      called.push("first");
      meets.add(() => called.push("added in the meeting"));
    });
    // A list of one entry of 8 bytes: the slot, then `touched`.
    const list = new DataView(new ArrayBuffer(16 * 8));
    list.setUint32(0, entityIndex(other), true);
    list.setUint32(4, 1, true);
    meets.hear(engine, list, 0, 1);
    return called;
  } finally {
    await engine.stop();
  }
}

describe("the memory of onMeet in a bundle", () => {
  it("no hero, no meets", async () => {
    // And a hero keeps, for one meeting, the callbacks it had when the meeting started.
    expect(await calledInOneMeeting()).toEqual(["first"]);
    const root = mkdtempSync(path.join(tmpdir(), "gwen-meets-bundle-"));
    try {
      for (const name of ["physics2d", "physics3d"]) {
        const entry = path.join(pkgRoot, "..", name, "dist/index.js");
        expect(existsSync(entry), `${entry} is missing: run pnpm build first`).toBe(true);
        const from = JSON.stringify(entry);
        const bare = await bundle(root, [
          `import { defineCollisions, useKinematicBody } from ${from};`,
          "console.log(defineCollisions, useKinematicBody);",
        ]);
        const hero = await bundle(root, [
          `import { useCharacterController } from ${from};`,
          "console.log(useCharacterController);",
        ]);
        expect(hero, name).toContain("onMeet");
        // A minified `dist` renames the functions of the memory, not its members. A hero game has
        // this one, so its absence says something.
        expect(hero, name).toContain("get listening()");
        expect(bare, name).not.toContain("get listening()");
        expect(bare, name).not.toContain("onMeet");
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});
