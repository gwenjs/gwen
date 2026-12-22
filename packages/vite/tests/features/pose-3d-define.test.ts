// gwen() — `__GWEN_POSE3D__` follows the resolved engine variant, in a build and on the dev server:
// off for `physics2d`, on for every other variant.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ViteDevServer } from "vite";
import { afterEach, describe, expect, it } from "vitest";
import { gwen } from "../../src/index.js";
import { build, createServer, withoutPrebundle } from "../isolated-server.js";

/** The strings a game build keeps for each value of the constant. */
const ON = "spawn-pose-writes-3d";
const OFF = "spawn-pose-stays-flat";
const GAME = `declare const __GWEN_POSE3D__: boolean | undefined;
const pose3d = typeof __GWEN_POSE3D__ !== "undefined" ? __GWEN_POSE3D__ : true;
export const pose = pose3d ? "${ON}" : "${OFF}";
`;
const FOLDED_ON = { on: true, off: false, unfolded: false };
const FOLDED_OFF = { on: false, off: true, unfolded: false };

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function writeConfig(root: string, variant: string | undefined): void {
  const engine = variant === undefined ? "" : ` engine: { variant: ${JSON.stringify(variant)} } `;
  fs.writeFileSync(path.join(root, "gwen.config.ts"), `export default {${engine}};\n`);
}

/** A temp project of its own: the config loader keeps the first read of a path. */
function project(variant: string | undefined): string {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gwen-pose-3d-")));
  roots.push(root);
  writeConfig(root, variant);
  fs.mkdirSync(path.join(root, "src"));
  fs.writeFileSync(path.join(root, "src", "main.ts"), GAME);
  return root;
}

/** Minified production build of the project: which markers the output holds. */
async function folded(root: string): Promise<typeof FOLDED_ON> {
  const result = await build({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: gwen(),
    build: {
      write: false,
      minify: true,
      lib: { entry: path.join(root, "src", "main.ts"), formats: ["es"], fileName: "out" },
    },
  });
  const code = (Array.isArray(result) ? result : [result])
    .flatMap((group) => ("output" in group ? group.output : []))
    .flatMap((item) => (item.type === "chunk" ? [item.code] : []))
    .join("\n");
  return {
    on: code.includes(ON),
    off: code.includes(OFF),
    unfolded: code.includes("__GWEN_POSE3D__"),
  };
}

function openServer(root: string): Promise<ViteDevServer> {
  return createServer({
    configFile: false,
    root,
    logLevel: "silent",
    appType: "custom",
    optimizeDeps: { noDiscovery: true },
    plugins: [...gwen(), withoutPrebundle()],
    server: { middlewareMode: true, hmr: false, watch: null },
  });
}

function defineOf(server: ViteDevServer): unknown {
  return server.config.define?.["__GWEN_POSE3D__"];
}

async function devDefine(variant: string | undefined): Promise<unknown> {
  let server: ViteDevServer | undefined;
  try {
    server = await openServer(project(variant));
    return defineOf(server);
  } finally {
    await server?.close();
  }
}

describe("gwen() — 3D pose constant", () => {
  it("a build with variant light or none folds the 3D pose constant to on", async () => {
    expect({
      light: await folded(project("light")),
      none: await folded(project(undefined)),
    }).toEqual({ light: FOLDED_ON, none: FOLDED_ON });
  }, 60_000);

  it("a physics3d build folds the 3D pose constant to on", async () => {
    expect(await folded(project("physics3d"))).toEqual(FOLDED_ON);
  }, 60_000);

  it("a physics2d build folds the 3D pose constant to off", async () => {
    expect(await folded(project("physics2d"))).toEqual(FOLDED_OFF);
  }, 60_000);

  it("a module core build of physics2d folds the 3D pose constant to off", async () => {
    const root = project(undefined);
    fs.mkdirSync(path.join(root, "src", "modules"));
    fs.writeFileSync(
      path.join(root, "src", "modules", "flat.ts"),
      'export default { meta: { name: "flat", coreBuild: { id: "physics2d" } }, setup() {} };\n',
    );
    expect(await folded(root)).toEqual(FOLDED_OFF);
  }, 60_000);

  it("the dev server defines the 3D pose constant from the variant", async () => {
    expect({
      physics2d: await devDefine("physics2d"),
      light: await devDefine("light"),
      physics3d: await devDefine("physics3d"),
      none: await devDefine(undefined),
    }).toEqual({ physics2d: "false", light: "true", physics3d: "true", none: "true" });
  }, 60_000);

  it("a dev server restart takes the 3D pose constant of the new variant", async () => {
    const root = project("light");
    let server: ViteDevServer | undefined;
    try {
      server = await openServer(root);
      const before = defineOf(server);
      writeConfig(root, "physics2d");
      await server.restart();
      expect({ before, after: defineOf(server) }).toEqual({ before: "true", after: "false" });
    } finally {
      await server?.close();
    }
  }, 60_000);
});
