/**
 * The entry tag of a page, on a real build and a real dev server: a built page asks only for files
 * that are there, and the game has one address.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin, ViteDevServer } from "vite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { build, createServer, withoutPrebundle } from "./isolated-server.js";

const ENTRY = "/@gwenjs/gwen-entry";
const TAG = `<script type="module" src="${ENTRY}"></script>`;
/** The name of the only scene: the code of the game holds it. */
const GAME = "GAME_OF_THE_ENTRY_TAG";

let root: string;
let server: ViteDevServer | undefined;

function write(file: string, text: string): void {
  const full = join(root, file);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
}

const page = (body: string): string => `<!doctype html><html><body>${body}</body></html>`;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-entry-tag-")));
  write("gwen.config.ts", "export default { modules: [] };\n");
  write(
    "src/scenes/level.ts",
    `import { defineScene } from "@gwenjs/core/scene";\nexport default defineScene("${GAME}", () => {});\n`,
  );
  write("main.ts", `import "${ENTRY}";\n`);
  // The dev server resolves what the entry imports. `rmSync` removes the link, not its target.
  symlinkSync(
    fileURLToPath(new URL("../node_modules", import.meta.url)),
    join(root, "node_modules"),
  );
});

afterEach(async () => {
  await server?.close();
  server = undefined;
  rmSync(root, { recursive: true, force: true });
});

/** The tag the CLI adds in a `pre` hook of its own, after the one of `gwen()`. */
const lateTag: Plugin = {
  name: "test:late-entry-tag",
  transformIndexHtml: { order: "pre", handler: (html) => html + TAG },
};

/** A build in memory of the page `input`: what the built page asks for. */
async function built({ base = "/", input = "index.html", plugins = [] as Plugin[] } = {}) {
  const result = await build({
    root,
    base,
    configFile: false,
    logLevel: "silent",
    plugins: [...gwen(), ...plugins],
    build: {
      write: false,
      minify: false,
      rolldownOptions: { input: join(root, input), external: [/^@gwenjs\//] },
    },
  });
  const files = new Map<string, string>();
  for (const each of Array.isArray(result) ? result : [result]) {
    if (!("output" in each)) continue;
    for (const file of each.output) {
      files.set(file.fileName, file.type === "chunk" ? file.code : String(file.source));
    }
  }
  const html = files.get(input) ?? "";
  const file = (url: string): string | undefined =>
    url.startsWith(base) ? files.get(url.slice(base.length)) : undefined;
  const scripts = [...html.matchAll(/<script\b[^>]*type="module"[^>]*>/g)].map(
    ([tag]) => /\ssrc="([^"]*)"/.exec(tag)?.[1] ?? "",
  );
  return {
    scripts: scripts.length,
    missing: [...html.matchAll(/\s(?:src|href)="([^"]*)"/g)]
      .map((match) => match[1] ?? "")
      .filter((url) => file(url) === undefined),
    namesEntry: html.includes("/@gwenjs/"),
    game: scripts.some((url) => file(url)?.includes(GAME) === true),
  };
}

/** What a sound built page asks for. */
const SOUND = { scripts: 1, missing: [], namesEntry: false, game: true };

/** A listening dev server of the project. Returns what reads one of its paths. */
async function serve(base = "/", plugins: Plugin[] = []) {
  await server?.close();
  const started = await createServer({
    root,
    base,
    configFile: false,
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true },
    server: { port: 0, preTransformRequests: false, watch: null },
    plugins: [...gwen(), ...plugins, withoutPrebundle()],
  });
  server = started;
  await started.listen();
  const address = started.httpServer?.address();
  if (typeof address !== "object" || address === null) throw new Error("no server address");
  return async (path: string) => {
    const answer = await fetch(`http://127.0.0.1:${address.port}${path}`, {
      headers: { accept: path.endsWith("/") ? "text/html" : "*/*" },
    });
    const type = answer.headers.get("content-type") ?? "";
    return { status: answer.status, type, body: await answer.text() };
  };
}

/** Returns each page as the dev server holds it right after the `pre` hook of `gwen()`. */
async function afterGwen() {
  const seen: string[] = [];
  await serve("/", [
    {
      name: "test:after-gwen",
      transformIndexHtml: {
        order: "pre",
        handler(html) {
          seen.push(html);
        },
      },
    },
  ]);
  return async (html: string) => {
    await server?.transformIndexHtml("/index.html", html);
    return seen.at(-1);
  };
}

const tags = (html: string): number => html.split(TAG).length - 1;

/** Every address of the entry in the served page. */
const tagAddresses = (html: string): string[] =>
  [...html.matchAll(/src="([^"]*gwen-entry[^"]*)"/g)].map((match) => match[1] ?? "");

const importAddress = (code: string): string => /import\s+"([^"]+)"/.exec(code)?.[1] ?? "";

describe("the entry tag of a page", { timeout: 60_000 }, () => {
  it("a build of a page with no tag has the game", async () => {
    write("index.html", page("<p>own</p>"));
    expect(await built()).toEqual(SOUND);
  });

  it("a build leaves no source tag, at the root and under a base", async () => {
    write("index.html", page(TAG));
    expect(await built()).toEqual(SOUND);
    expect(await built({ base: "/sub/" })).toEqual(SOUND);
  });

  it("a build of .gwen/index.html asks only for built files", async () => {
    for (const body of [TAG, ""]) {
      write(".gwen/index.html", page(body));
      expect(await built({ input: ".gwen/index.html" }), body).toEqual(SOUND);
    }
  });

  it("only a script element of the page counts as the tag", async () => {
    const added = {
      "plain tag": [page(TAG), 0],
      "upper case, single quotes": [page(`<SCRIPT SRC='${ENTRY}' TYPE="module"></SCRIPT>`), 0],
      "no quotes, src first": [page(`<!----><script async src=${ENTRY} type=module></script>`), 0],
      "comment naming the entry": [page(`<!-- ${ENTRY} -->`), 1],
      "tag in a comment": [page(`<!-- ${TAG} -->`), 1],
      "script text": [page(`<script>const entry = "${ENTRY}";</script>`), 1],
      "script text with a tag": [
        page(`<script>const tag = '<script src="${ENTRY}">';</script>`),
        1,
      ],
      "inline import": [page(`<script type="module">import "${ENTRY}";</script>`), 1],
      "classic script": [page(`<script src="${ENTRY}"></script>`), 1],
      "data-src": [page(`<script type="module" data-src="${ENTRY}"></script>`), 1],
      "attribute value": [page(`<div data-tag='<script type="module" src="${ENTRY}">'></div>`), 1],
      "text of a textarea": [page(`<textarea>${TAG}</textarea>`), 1],
      template: [page(`<template>${TAG}</template>`), 1],
      "after a template": [page(`<template><p></p></template>${TAG}`), 0],
    } as const;
    const transform = await afterGwen();
    const actual: Record<string, number> = {};
    for (const [name, [html]] of Object.entries(added)) {
      actual[name] = tags((await transform(html)) ?? "") - tags(html);
    }
    expect(actual).toEqual(
      Object.fromEntries(Object.entries(added).map(([name, [, count]]) => [name, count])),
    );
  });

  it("the added tag ends the page and leaves its text", async () => {
    const transform = await afterGwen();
    for (const html of [
      "",
      "<!doctype html><p>no body end</p>",
      page("<!-- </body> -->"),
      page(`<script>const end = "</body>";</script>`),
    ]) {
      expect(await transform(html), html).toBe(`${html}${TAG}\n`);
    }
  });

  it("the dev tag follows the base", async () => {
    write("index.html", page("<p>own</p>"));
    const get = await serve("/sub/");
    const [address = ""] = tagAddresses((await get("/sub/")).body);
    expect(address).toBe(`/sub${ENTRY}`);
    const entry = await get(address);
    expect(entry.status).toBe(200);
    expect(entry.type).toContain("javascript");
  });

  it("an import and the tag share one address in dev", async () => {
    write("index.html", page(TAG));
    for (const base of ["/", "/sub/"]) {
      const get = await serve(base);
      const imported = importAddress((await get(`${base}main.ts`)).body);
      const address = `${base}${ENTRY.slice(1)}`;
      expect({ imported, tags: tagAddresses((await get(base)).body) }).toEqual({
        imported: address,
        tags: [address],
      });
      expect((await get(address)).body).toContain("createEngine");
    }
  });

  it("a build of a page that imports the entry has one script", async () => {
    for (const body of [
      `<script type="module" src="/main.ts"></script>`,
      `<script type="module">import "${ENTRY}";</script>`,
    ]) {
      write("index.html", page(body));
      expect(await built(), body).toEqual(SOUND);
    }
  });

  it("an importing page with a later hook tag keeps one script", async () => {
    write("index.html", page(`<script type="module" src="/main.ts"></script>`));
    expect(await built({ plugins: [lateTag] })).toEqual(SOUND);
    const get = await serve("/", [lateTag]);
    const served = tagAddresses((await get("/")).body);
    expect(served.length).toBeGreaterThan(0);
    expect([...new Set([...served, importAddress((await get("/main.ts")).body)])]).toEqual([ENTRY]);
  });
});
