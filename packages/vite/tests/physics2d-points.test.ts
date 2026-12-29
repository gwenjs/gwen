/**
 * Real production builds of a 2D game: the code of `usePolygonCollider` and `usePolylineCollider`
 * ships only in a game that calls them.
 */

import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { build } from "./isolated-server.js";

const packages = fileURLToPath(new URL("../../", import.meta.url));
const TIMEOUT = 120_000;
/** The name a composable gives in its errors: a string of its module, kept by the minifier. */
const MARKS = ["usePolygonCollider", "usePolylineCollider"] as const;

let base = "";
let apps = 0;
beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "gwen-vite-physics2d-points-")));
  mkdirSync(join(base, "node_modules", "@gwenjs"), { recursive: true });
  for (const name of ["app", "core", "kit", "physics2d", "vite"]) {
    symlinkSync(join(packages, name), join(base, "node_modules", "@gwenjs", name), "dir");
  }
});
afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

/** A game of one scene and one static actor that adds the collider `name` with `options`. */
function game(name: string, options: string): string {
  const root = join(base, `app-${(apps += 1)}`);
  const write = (file: string, text: string): void => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  write("package.json", `{ "name": "game", "type": "module" }`);
  write(
    "gwen.config.ts",
    `import { defineConfig } from "@gwenjs/app";\nimport physics2d from "@gwenjs/physics2d/module";\nexport default defineConfig({ mainScene: "main", modules: [physics2d()] });\n`,
  );
  write(
    "index.html",
    `<!doctype html><html><body><script type="module" src="/@gwenjs/gwen-entry"></script></body></html>`,
  );
  write(
    "src/scenes/main.ts",
    `import { defineScene } from "@gwenjs/core/scene";\nimport { Ground } from "../ground";\nexport const Main = defineScene("main", () => {\n  console.log(Ground);\n});\n`,
  );
  write(
    "src/ground.ts",
    `import { ${name} } from "@gwenjs/physics2d";\nimport { defineActor, definePrefab } from "@gwenjs/core/actor";\nexport const Ground = defineActor(definePrefab([]), () => {\n  ${name}(${options});\n});\n`,
  );
  return root;
}

/** The marks a minified production build of that game holds, or the error of the build. */
async function marksOf(name: string, options: string): Promise<unknown> {
  try {
    const root = game(name, options);
    const result = await build({
      root,
      configFile: false,
      mode: "production",
      logLevel: "silent",
      plugins: gwen({ root }),
      build: { write: false, minify: true },
    });
    const code = (Array.isArray(result) ? result : [result])
      .flatMap((group) => ("output" in group ? group.output : []))
      .map((item) => (item.type === "chunk" ? item.code : ""))
      .join("\n");
    return MARKS.filter((mark) => code.includes(mark));
  } catch (error) {
    return error;
  }
}

describe("the 2D point colliders in a production build", () => {
  it(
    "only a game with a point collider ships its code",
    async () => {
      const points = "{ points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }] }";
      const built = {
        box: await marksOf("useBoxCollider", "{ w: 1, h: 1 }"),
        polygon: await marksOf("usePolygonCollider", points),
        polyline: await marksOf("usePolylineCollider", points),
      };
      expect(built).toEqual({
        box: [],
        polygon: ["usePolygonCollider"],
        polyline: ["usePolylineCollider"],
      });
    },
    TIMEOUT,
  );
});
