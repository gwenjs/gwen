/**
 * The dev server maps a stack of the page to the place in the source of the author:
 * `gwen:error-stack {id, stack}` in, `gwen:error-place {id, place}` out, to the page that asked.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Plugin, ViteDevServer } from "vite";
import { gwen } from "../src/index.js";
import { flatPlugins } from "./hmr-helpers.js";
import { createServer } from "./isolated-server.js";

/** Types and blank lines before the throw, so the served line is not the source line. */
const source = (name: string): string =>
  [
    "interface Unused {",
    "  value: number;",
    "}",
    "",
    "",
    `export function ${name}(): never {`,
    "  type Gone = string;",
    "",
    '  throw new Error("boom");',
    "}",
    "",
  ].join("\n");

const SOURCE_LINE = 9;

/** A module with no source map: the transform answers an empty one. */
const unmapped: Plugin = {
  name: "test:unmapped",
  transform(code, id) {
    return id.endsWith("nomap.js") ? { code: `\n${code}`, map: { mappings: "" } } : null;
  },
};

interface Dev {
  readonly origin: string;
  readonly server: ViteDevServer;
  /** The `/@fs/` url of the module of a `@gwenjs/*` package, outside the app. */
  readonly library: string;
}

const closers: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

async function start(): Promise<Dev> {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "gwen-dev-errors-")));
  closers.push(() => rmSync(base, { recursive: true, force: true }));
  const files: Record<string, string> = {
    "app/src/a.ts": source("boom"),
    "app/src/kept.ts": `${source("kept")}import "./saved";\n`,
    "app/src/saved.ts": "export {};\n",
    "app/src/nomap.js": 'export function nomap() {\n  throw new Error("boom");\n}\n',
    "app/src/unseen.ts": source("unseen"),
    "app/node_modules/dep/index.ts": source("dep"),
    "library/package.json": JSON.stringify({ name: "@gwenjs/fake", type: "module" }),
    "library/index.ts": source("library"),
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(base, file)), { recursive: true });
    writeFileSync(join(base, file), text);
  }
  const hmr = flatPlugins(gwen()).find((plugin) => plugin.name === "gwen:hmr");
  if (hmr === undefined) throw new Error("gwen() has no gwen:hmr");
  const server = await createServer({
    root: join(base, "app"),
    configFile: false,
    logLevel: "silent",
    plugins: [hmr, unmapped],
    server: { fs: { allow: [base] } },
  });
  closers.push(() => server.close());
  await server.listen();
  const address = server.httpServer?.address();
  if (typeof address !== "object" || address === null) throw new Error("no server address");
  return {
    origin: `http://127.0.0.1:${address.port}`,
    server,
    library: `/@fs${join(base, "library/index.ts")}`,
  };
}

/** `url:line:column` of the `throw` in the served code of `url`, which the server now knows. */
async function frame(dev: Dev, url: string): Promise<string> {
  const served = await dev.server.transformRequest(url);
  const lines = served?.code.split("\n") ?? [];
  const at = lines.findIndex((line) => line.includes("throw new Error"));
  expect(at).toBeGreaterThanOrEqual(0);
  return `${dev.origin}${url}:${at + 1}:${(lines[at] ?? "").indexOf("throw") + 1}`;
}

interface Answer {
  readonly id: number;
  readonly place: { readonly file: string; readonly line: number } | null;
}

/** A page on the dev server socket: what it asked and what it got. */
async function openPage(dev: Dev) {
  const url = `${dev.origin.replace("http", "ws")}/?token=${dev.server.config.webSocketToken}`;
  const socket = new WebSocket(url, "vite-hmr");
  closers.push(() => socket.close());
  const answers: Answer[] = [];
  socket.addEventListener("message", (message) => {
    const payload = JSON.parse(String(message.data));
    if (payload.type === "custom" && payload.event === "gwen:error-place") {
      answers.push(payload.data);
    }
  });
  await new Promise<void>((done, fail) => {
    socket.addEventListener("open", () => done());
    socket.addEventListener("error", () => fail(new Error("the socket did not open")));
  });
  return {
    ask(id: number, stack: string): void {
      const data = { id, stack };
      socket.send(JSON.stringify({ type: "custom", event: "gwen:error-stack", data }));
    },
    answers: (): Answer[] => [...answers].sort((a, b) => a.id - b.id),
  };
}

const soon = { timeout: 3_000 };
const inApp = { file: "src/a.ts", line: SOURCE_LINE };

describe("gwen:error-stack", { timeout: 20_000 }, () => {
  it("maps three stack formats", async () => {
    const dev = await start();
    const at = await frame(dev, "/src/a.ts");
    const stamped = at.replace("/src/a.ts", "/src/a.ts?t=1700000000000");
    expect(at).not.toContain(`:${SOURCE_LINE}:`);
    const page = await openPage(dev);
    page.ask(1, `Error: boom\n    at boom (${stamped})\n`);
    page.ask(2, `boom@${stamped}\n`);
    page.ask(3, `boom@${at}\nmodule code@${dev.origin}/src/a.ts:1:1`);
    await expect.poll(page.answers, soon).toEqual([
      { id: 1, place: inApp },
      { id: 2, place: inApp },
      { id: 3, place: inApp },
    ]);
  });

  it("skips GWEN and node_modules frames", async () => {
    const dev = await start();
    const author = await frame(dev, "/src/a.ts");
    const skipped = [await frame(dev, dev.library), await frame(dev, "/node_modules/dep/index.ts")];
    const above = skipped.map((at) => `    at inner (${at})\n`).join("");
    const page = await openPage(dev);
    page.ask(1, `Error: boom\n${above}    at boom (${author})\n`);
    page.ask(2, `Error: boom\n${above}`);
    await expect.poll(page.answers, soon).toEqual([
      { id: 1, place: inApp },
      { id: 2, place: null },
    ]);
  });

  it("answers only the asking page", async () => {
    const dev = await start();
    const at = await frame(dev, "/src/a.ts");
    const asking = await openPage(dev);
    const other = await openPage(dev);
    asking.ask(1, `boom@${at}`);
    await expect.poll(asking.answers, soon).toEqual([{ id: 1, place: inApp }]);
    other.ask(2, `boom@${at}`);
    await expect.poll(other.answers, soon).toEqual([{ id: 2, place: inApp }]);
    expect(asking.answers()).toEqual([{ id: 1, place: inApp }]);
  });

  it("a module a save invalidated keeps its place", async () => {
    const dev = await start();
    const at = await frame(dev, "/src/kept.ts");
    const graph = dev.server.environments.client.moduleGraph;
    // The save of an import: Vite drops the transform of its importer, and the page keeps it.
    graph.onFileChange(join(dev.server.config.root, "src/saved.ts"));
    expect((await graph.getModuleByUrl("/src/kept.ts"))?.transformResult).toBeNull();
    const page = await openPage(dev);
    page.ask(1, `boom@${at}`);
    await expect
      .poll(page.answers, soon)
      .toEqual([{ id: 1, place: { file: "src/kept.ts", line: SOURCE_LINE } }]);
  });

  it("no place without module or map", async () => {
    const dev = await start();
    const nomap = await frame(dev, "/src/nomap.js");
    const page = await openPage(dev);
    page.ask(1, `Error: boom\n    at unseen (${dev.origin}/src/unseen.ts:9:3)\n`);
    page.ask(2, `Error: boom\n    at gone (${dev.origin}/nowhere.ts:1:1)\n`);
    page.ask(3, `Error: boom\n    at nomap (${nomap})\n`);
    page.ask(4, "Error: boom");
    await expect.poll(page.answers, soon).toEqual([
      { id: 1, place: null },
      { id: 2, place: null },
      { id: 3, place: null },
      { id: 4, place: null },
    ]);
  });
});
