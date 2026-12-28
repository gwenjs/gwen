/**
 * What the optimizer of the dev server is told to pre-bundle (#2036). A framework provider goes
 * through `@gwenjs/app`: a game that cannot resolve it from its root gets no such entry, so Vite
 * logs no dependency it cannot resolve. An installed package a module declares is listed too, and
 * the crawl starts from the game sources beside what Vite or the config of the game already names.
 */
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createLogger } from "vite";
import { expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { createServer } from "./isolated-server.js";

const workspace = fileURLToPath(new URL("../../", import.meta.url));
const fixtures = fileURLToPath(new URL("./fixtures/", import.meta.url));

/** A fixture package of a game: copied into `node_modules`, or beside it and linked there. */
interface Declared {
  readonly fixture: "state" | "writer";
  readonly linked?: boolean;
}

interface Game {
  readonly declared?: readonly Declared[];
  /** The `optimizeDeps.exclude` of the config of the game. */
  readonly exclude?: string[];
  /** The `optimizeDeps.entries` of the config of the game. */
  readonly entries?: string[];
  /** The `build.rollupOptions.input` of the config of the game. */
  readonly input?: string;
}

function install(root: string, { fixture, linked }: Declared): void {
  const name = `fixture-provider-dev-${fixture}`;
  const installed = join(root, "node_modules", name);
  const folder = linked === true ? join(root, "linked", name) : installed;
  cpSync(join(fixtures, `provider-dev-${fixture}`), folder, { recursive: true });
  if (linked === true) symlinkSync(folder, installed, "dir");
}

/** The client lists and the log of a dev server of a game that links `packages`. */
async function optimizerOf(
  packages: readonly string[],
  { declared = [], exclude, entries, input }: Game = {},
) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-provider-")));
  const lines: string[] = [];
  const customLogger = createLogger("info");
  for (const level of ["info", "warn", "error"] as const) {
    customLogger[level] = (message) => {
      lines.push(message);
    };
  }
  let server: Awaited<ReturnType<typeof createServer>> | undefined;
  try {
    const names = declared.map(({ fixture }) => `fixture-provider-dev-${fixture}`);
    writeFileSync(
      join(root, "gwen.config.ts"),
      [
        ...names.map((name, index) => `import module${index} from "${name}/module";`),
        `export default { modules: [${names.map((_, index) => `module${index}`).join(", ")}] };`,
        "",
      ].join("\n"),
    );
    mkdirSync(join(root, "node_modules", "@gwenjs"), { recursive: true });
    for (const name of packages) {
      symlinkSync(join(workspace, name), join(root, "node_modules", "@gwenjs", name), "dir");
    }
    for (const each of declared) install(root, each);
    server = await createServer({
      root,
      configFile: false,
      customLogger,
      clearScreen: false,
      plugins: gwen(),
      optimizeDeps: {
        ...(exclude === undefined ? {} : { exclude }),
        ...(entries === undefined ? {} : { entries }),
      },
      build: input === undefined ? {} : { rollupOptions: { input } },
      server: { middlewareMode: true, hmr: false, watch: null },
    });
    const client = server.environments.client;
    await client.depsOptimizer?.scanProcessing;
    const { include = [], entries: crawled = [] } = client.config.optimizeDeps;
    return { include, entries: [crawled].flat(), lines };
  } finally {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  }
}

const unresolved = (lines: readonly string[]): string[] =>
  lines.filter((line) => line.includes("Failed to resolve dependency"));

it("a provider is included only when it resolves from the game root", async () => {
  const withApp = await optimizerOf(["core", "kit", "app"]);
  expect(withApp.include).toContain("@gwenjs/app > @gwenjs/renderer-core");
  expect(unresolved(withApp.lines)).toEqual([]);

  const withoutApp = await optimizerOf(["core", "kit"]);
  expect(withoutApp.include.filter((id) => id.startsWith("@gwenjs/app > "))).toEqual([]);
  expect(unresolved(withoutApp.lines)).toEqual([]);
}, 60_000);

const declaredIds = (include: readonly string[]): string[] =>
  include.filter((id) => id.startsWith("fixture-provider-dev-"));

it("an installed declared package is included, unless linked or excluded", async () => {
  const links = ["core", "kit", "app"];
  const writer = "fixture-provider-dev-writer";

  const mixed = await optimizerOf(links, {
    declared: [{ fixture: "state", linked: true }, { fixture: "writer" }],
  });
  expect(declaredIds(mixed.include)).toEqual([writer]);

  const excluded = await optimizerOf(links, {
    declared: [{ fixture: "state" }, { fixture: "writer" }],
    exclude: [writer],
  });
  expect(declaredIds(excluded.include)).toEqual(["fixture-provider-dev-state"]);
}, 60_000);

it("the crawl keeps the html pages, the build input or the entries of the config", async () => {
  const links = ["core", "kit", "app"];
  const scenes = "src/scenes/*.ts";

  const pages = await optimizerOf(links);
  expect(pages.entries).toEqual(expect.arrayContaining(["**/*.html", scenes]));

  const listed = await optimizerOf(links, { entries: ["pages/a.html"] });
  expect(listed.entries).toEqual(expect.arrayContaining(["pages/a.html", scenes]));
  expect(listed.entries).not.toContain("**/*.html");

  const built = await optimizerOf(links, { input: "pages/b.html" });
  expect(built.entries).toEqual(expect.arrayContaining(["pages/b.html", scenes]));
  expect(built.entries).not.toContain("**/*.html");
}, 60_000);
