/**
 * @file The kit of the page "Publish a kit", compiled by `gwenLibrary()`, packed, installed from a
 * test registry in a strict game outside of the workspace: its dev check, its bundle, its types, the
 * kit profile and its imports. Needs `pnpm build:ts`.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

import { MODULES, removeFolders, write } from "./first-kit-setup.ts";

const KIT = fileURLToPath(new URL("./fixtures/publish-kit/kit/package.json", import.meta.url));
const SETUP = new URL("./publish-kit-setup.ts", import.meta.url).href;
const BUILT = new URL("../node_modules/@gwenjs/vite/src/pipeline/built-imports.ts", import.meta.url)
  .href;
const CLI = path.join(MODULES, "@gwenjs/plugin-conformance/dist/cli.js");
const DEV_TEXT = "drops kit: a drop cannot rise";
const DRIVER = fileURLToPath(new URL("./fixtures/publish-kit/frozen-run.ts", import.meta.url));
/** Strict, and the `.d.ts` are read: a type that resolves to nothing is an error, not an `any`. */
const STRICT_TSC = [
  "--ignoreConfig",
  "--noEmit",
  "--strict",
  "--skipLibCheck",
  "false",
  "--target",
  "ES2022",
  "--module",
  "ESNext",
  "--moduleResolution",
  "bundler",
  "--lib",
  "ESNext,DOM",
  "--types",
  "node",
];

/** The helpers, loaded once the kit is there: a missing kit is a failed assertion. */
async function helpers() {
  expect(existsSync(KIT), "the kit of the fixture").toBe(true);
  const loaded: typeof import("./publish-kit-setup.ts") = await import(/* @vite-ignore */ SETUP);
  return loaded;
}

// One kit, one install and one production build for the whole file.
let kit: string | undefined;
let game: Promise<{ readonly root: string }> | undefined;
let bundle: Promise<string> | undefined;

async function built() {
  const help = await helpers();
  kit ??= help.builtDrops();
  return { help, kit };
}

async function installed() {
  const { help, kit: dir } = await built();
  game ??= help.installedGame(dir);
  return { help, kit: dir, root: (await game).root };
}

async function produced() {
  const { help, root } = await installed();
  bundle ??= help.bundleOf(root);
  return bundle;
}

afterAll(removeFolders);

describe("the published kit", { timeout: 400_000 }, () => {
  it("the dev check speaks in dev, not in the build", async () => {
    const { help, root } = await installed();

    // `NODE_ENV=production`: only the define of the dev server can make the kit speak.
    const served = await help.run(root, process.execPath, ["serve.mjs"], {
      NODE_ENV: "production",
    });
    expect(served.status, served.output).toBe(0);
    expect(served.output).toContain(DEV_TEXT);

    const production = await produced();
    // The function that holds the check is in the build, with both of its answers.
    expect(production).toContain("drops:rises");
    expect(production).toContain("drops:falls");
    expect(production).not.toContain(DEV_TEXT);
  });

  it("an unused installed actor leaves the bundle", async () => {
    const production = await produced();

    expect(production).toMatch(/["'`]Drop["'`]/);
    expect(production).toMatch(/["'`]Cloud["'`]/);
    expect(production).not.toContain("Puddle");
  });

  it("tsc passes and refuses a wrong use", async () => {
    const { help, kit: dir, root } = await installed();
    const tsc = (cwd: string) =>
      help.run(cwd, process.execPath, [
        path.join(cwd === dir ? MODULES : path.join(root, "node_modules"), "typescript/bin/tsc"),
        "-p",
        "tsconfig.json",
      ]);

    const kitChecked = await tsc(dir);
    expect(kitChecked.status, kitChecked.output).toBe(0);
    const gameChecked = await tsc(root);
    expect(gameChecked.status, gameChecked.output).toBe(0);

    write(
      root,
      "src/wrong.ts",
      `import { useActor } from "@gwenjs/core/actor";
import { Cloud, fallOf } from "@publish-kit/drops";

fallOf("fast");
useActor(Cloud).nope();
`,
    );
    const refused = await tsc(root);
    expect(refused.status, refused.output).not.toBe(0);
    expect(refused.output).toMatch(/src\/wrong\.ts\(4,8\): error TS2345/);
    expect(refused.output).toMatch(/src\/wrong\.ts\(5,17\): error TS2339/);
  });

  it("the published kit passes the kit profile", async () => {
    const { help, kit: dir } = await built();
    expect(existsSync(CLI), "the conformance command").toBe(true);

    const checked = await help.run(dir, process.execPath, [CLI, "check", "--profile", "kit"]);

    expect(checked).toEqual({
      status: 0,
      output: expect.stringMatching(/^CONFORMANCE: 0 findings \(\d+ checks\)\n$/),
    });
  });

  it("the kit imports only promised or written names", async () => {
    const { help, kit: dir } = await built();
    const { BUILT_IMPORTS }: { BUILT_IMPORTS: readonly { module: string; name: string }[] } =
      await import(/* @vite-ignore */ BUILT);
    const promised = BUILT_IMPORTS.map((each) => `${each.module} ${each.name}`);

    const compiled = help.gwenImports(path.join(dir, "dist"), ".js");
    const written = help.gwenImports(path.join(dir, "src"), ".ts");

    expect(compiled.filter((each) => !written.includes(each) && !promised.includes(each))).toEqual(
      [],
    );
    // The build added a name of its own, the one a kit built today relies on.
    expect(compiled).toContain("@gwenjs/core/bootstrap asyncContext");
    expect(written).not.toContain("@gwenjs/core/bootstrap asyncContext");
  });

  it("the frozen kit has types where it is driven", () => {
    expect(existsSync(DRIVER), "the driver of the frozen kit").toBe(true);

    // The typecheck of this package leaves `tests/fixtures` out: the driver is checked here.
    const checked = spawnSync(
      process.execPath,
      [path.join(MODULES, "typescript/bin/tsc"), ...STRICT_TSC, DRIVER],
      { cwd: path.dirname(MODULES), encoding: "utf8" },
    );

    expect({ status: checked.status, output: checked.stdout }).toEqual({ status: 0, output: "" });
  });
});
