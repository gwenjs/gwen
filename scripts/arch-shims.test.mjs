import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// Without the script (the base) the tests fail on their assertion, not on the import.
let findShims = () => ["scripts/arch-shims.mjs does not exist"];
try {
  ({ findShims } = await import("./arch-shims.mjs"));
} catch (error) {
  if (error?.code !== "ERR_MODULE_NOT_FOUND") throw error;
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

test("no production file is only internal re-exports", () => {
  assert.deepEqual(findShims(root), []);
});

const VITE = `export default defineConfig({
  plugins: [dts({ include: ["src"] })],
  build: {
    lib: {
      entry: {
        index: resolve(__dirname, "src/index.ts"),
        internal: resolve(__dirname, "src/internal.ts"),
        "tools/debug": resolve(__dirname, "src/debug.ts"),
      },
      formats: ["es"],
    },
  },
});
`;

const MAP = {
  units: [{ id: "@p/p", kind: "package", path: "packages/p", role: "plugin" }],
  rules: [
    {
      kind: "layers",
      unit: "@p/p",
      layers: [
        { name: "kernel", paths: ["real.ts"] },
        { name: "entries", paths: ["errors.ts"] },
      ],
    },
  ],
};

const FILES = {
  "real.ts": "export const a = 1;\nexport type A = number;\n",
  // listed: nothing but re-exports of own files
  "shim.ts": 'export { a } from "./real";\n',
  "shim-star.ts": 'export * from "./real.js";\n',
  "shim-type.ts":
    '// the old path\nexport type {\n  A,\n} from "./real"; /* kept */\nexport { a } from "./real";\n',
  "deep/shim.ts": 'export * as real from "../real";\n',
  // spared: index, vite entries, entries layer of the map
  "index.ts": 'export { a } from "./real";\n',
  "deep/index.ts": 'export { a } from "../real";\n',
  "internal.ts": 'export { a } from "./real";\n',
  "debug.ts": 'export { a } from "./real";\n',
  "errors.ts": 'export { a } from "./real";\n',
  // spared: a local declaration, a cross-package re-export
  "mixed.ts": 'export const local = 1;\nexport { a } from "./real";\n',
  "cross.ts": 'export { b } from "@other/pkg";\n',
  "half.ts": 'export { a } from "./real";\nexport { b } from "@other/pkg";\n',
  "empty.ts": "// nothing\n",
};

test("findShims lists a pure re-export file and spares entry, index, mixed and cross-package files", () => {
  const dir = mkdtempSync(join(tmpdir(), "arch-shims-"));
  try {
    const put = (rel, text) => {
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      writeFileSync(join(dir, rel), text);
    };
    put("architecture/map.json", JSON.stringify(MAP));
    put("packages/p/vite.config.ts", VITE);
    for (const [rel, text] of Object.entries(FILES)) put(`packages/p/src/${rel}`, text);
    assert.deepEqual(findShims(dir), [
      "packages/p/src/deep/shim.ts",
      "packages/p/src/shim-star.ts",
      "packages/p/src/shim-type.ts",
      "packages/p/src/shim.ts",
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
