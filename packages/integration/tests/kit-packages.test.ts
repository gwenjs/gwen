/**
 * @file A kit imports a plugin the game did not install: a real production `vite build` with the
 * public `gwen()` says which command to run. Needs `pnpm build:ts`.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gwen } from "@gwenjs/vite";
import { build } from "vite";
import { afterEach, describe, expect, it } from "vitest";

const LINKED = fileURLToPath(new URL("../node_modules/@gwenjs", import.meta.url));
const CODE = "APP:PACKAGE_ISSUES";

const CONFIG = `
import { defineConfig } from "@gwenjs/app";
import kit from "fix-kit/module";
export default defineConfig({ modules: [kit()] });
`;

/** The kit imports its required plugin at the top of its file. */
const KIT_MODULE = `
import "fix-plugin";
import { defineGwenModule } from "@gwenjs/kit/module";
export default defineGwenModule({ meta: { name: "fix-kit" }, setup() {} });
`;

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function write(dir: string, file: string, text: string): void {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
}

/** The files of the kit, in `dir`, with `peers` as its `peerDependencies`. */
function writeKit(dir: string, peers: object = { "fix-plugin": "^1.0.0" }): void {
  const manifest = {
    name: "fix-kit",
    version: "1.0.0",
    type: "module",
    exports: { "./module": "./module.js" },
    gwen: { type: "kit" },
    peerDependencies: peers,
  };
  write(dir, "package.json", JSON.stringify(manifest));
  write(dir, "module.js", KIT_MODULE);
}

/** A game that lists the kit and not its plugin. */
function game(): string {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "gwen-kit-packages-")));
  roots.push(root);
  const manifest = { name: "kit-packages-game", type: "module" };
  write(
    root,
    "package.json",
    JSON.stringify({ ...manifest, dependencies: { "fix-kit": "1.0.0" } }),
  );
  write(root, "gwen.config.ts", CONFIG);
  write(
    root,
    ".gwen/index.html",
    `<!doctype html><html><body><script type="module" src="/@gwenjs/gwen-entry"></script></body></html>`,
  );
  mkdirSync(path.join(root, "node_modules"));
  symlinkSync(LINKED, path.join(root, "node_modules", "@gwenjs"), "dir");
  return root;
}

/** The message of the package error in `error`, its causes or its `errors` list. */
function packageMessage(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  if ("code" in error && error.code === CODE && "message" in error) return String(error.message);
  if ("errors" in error && Array.isArray(error.errors)) {
    for (const each of error.errors) {
      const found = packageMessage(each);
      if (found !== undefined) return found;
    }
  }
  return "cause" in error ? packageMessage(error.cause) : undefined;
}

/** The first line a production build fails with, `"built"` when it does not fail. */
async function firstLine(root: string): Promise<string> {
  try {
    await build({
      root,
      configFile: false,
      logLevel: "silent",
      mode: "production",
      plugins: gwen({ root }),
      build: {
        outDir: "dist",
        rollupOptions: { input: { index: path.join(root, ".gwen/index.html") } },
      },
    });
    return "built";
  } catch (error) {
    return (packageMessage(error) ?? String(error)).split("\n")[0] ?? "";
  }
}

describe("a kit whose plugin the game does not list", { timeout: 240_000 }, () => {
  it("build names the missing plugin", async () => {
    const root = game();
    writeKit(path.join(root, "node_modules", "fix-kit"));

    const line = await firstLine(root);

    expect(line).toContain('run "gwen add fix-kit"');
    expect(line).toContain('"fix-plugin"');
  });

  it("build names it with pnpm", async () => {
    // pnpm puts the plugin beside the kit only: the kit loads it, the game does not list it.
    const root = game();
    const store = path.join(root, "node_modules", ".pnpm");
    const beside = path.join(store, "fix-kit@1.0.0", "node_modules");
    writeKit(path.join(beside, "fix-kit"));
    const plugin = {
      name: "fix-plugin",
      version: "1.0.0",
      type: "module",
      exports: { ".": "./index.js", "./module": "./index.js" },
    };
    write(path.join(beside, "fix-plugin"), "package.json", JSON.stringify(plugin));
    write(path.join(beside, "fix-plugin"), "index.js", "export default {};\n");
    symlinkSync(path.join(beside, "fix-kit"), path.join(root, "node_modules", "fix-kit"), "dir");

    const line = await firstLine(root);

    expect(line).toContain('run "gwen add fix-kit"');
    expect(line).toContain('"fix-plugin"');
  });
});

/** A kit that brings a camera in an optional slot, from a package the game does not have. */
const SLOT_KIT_MODULE = `
import { defineGwenModule, optionalModule } from "@gwenjs/kit/module";
export default defineGwenModule({
  meta: { name: "fix-kit" },
  modules: () => ({
    camera: optionalModule(async () => (await import("fix-camera/module")).default(), {
      package: "fix-camera",
    }),
  }),
  setup() {},
});
`;

describe("a kit whose optional package the game does not have", { timeout: 240_000 }, () => {
  it("build names the optional package", async () => {
    const root = game();
    const dir = path.join(root, "node_modules", "fix-kit");
    writeKit(dir, {});
    write(dir, "module.js", SLOT_KIT_MODULE);

    const line = await firstLine(root);

    expect(line).toContain('"fix-kit" needs "fix-camera"');
    expect(line).toContain('run "gwen add fix-kit"');
    expect(line).toContain("turn it off with `fixKit({ modules: { camera: false } })`");
  });
});
