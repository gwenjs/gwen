/** `gwen dev` with no `index.html`: the generated page, with and without a query string. */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { ViteDevServer } from "vite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { createServer, withoutPrebundle } from "./isolated-server.js";

const ENTRY = 'src="/@gwenjs/gwen-entry"';

let root: string;
const servers: ViteDevServer[] = [];

function write(file: string, text: string): void {
  const full = join(root, file);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-dev-page-")));
  write("gwen.config.ts", "export default { modules: [] };\n");
});

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
  rmSync(root, { recursive: true, force: true });
});

/** A listening dev server of the project. Returns what reads one of its paths. */
async function start(base?: string) {
  const started = await createServer({
    root,
    ...(base === undefined ? {} : { base }),
    configFile: false,
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true },
    server: { port: 0, preTransformRequests: false, watch: null },
    plugins: [...gwen(), withoutPrebundle()],
  });
  servers.push(started);
  await started.listen();
  const address = started.httpServer?.address();
  if (typeof address !== "object" || address === null) throw new Error("no server address");
  return async (path: string) => {
    const url = `http://127.0.0.1:${address.port}${path}`;
    const answer = await fetch(url, { redirect: "manual" });
    const type = answer.headers.get("content-type") ?? "";
    const location = answer.headers.get("location");
    return { status: answer.status, type, location, body: await answer.text() };
  };
}

type Read = Awaited<ReturnType<typeof start>>;

/** Reads the page of a game with no `index.html` at its base: 200, with the entry under the base. */
async function generatedPage(get: Read, base: string) {
  const page = await get(base);
  expect(page.status, base).toBe(200);
  expect(page.body, base).toContain(`src="${base}@gwenjs/gwen-entry"`);
  return page;
}

describe("the generated page of the dev server", { timeout: 60_000 }, () => {
  it("the generated page answers with a query string as at the root", async () => {
    const get = await start();
    const page = await get("/");
    expect(page.status).toBe(200);
    expect(page.body).toContain(ENTRY);
    expect(await get("/?level=2")).toEqual(page);
    expect(await get("/index.html?level=2")).toEqual(page);
    expect((await get("/other?x=1")).body).not.toContain(ENTRY);

    write("index.html", "<!doctype html><html><body><p>own page</p></body></html>");
    expect((await get("/?level=2")).body).toContain("own page");
  });

  it("generated page has the CLI head", async () => {
    const get = await start();
    const page = await get("/");
    expect(page.body).toMatch(/^<!doctype html>/i);
    expect(page.body).toContain('<meta charset="utf-8" />');
    expect(page.body).toContain(
      '<meta name="viewport" content="width=device-width, initial-scale=1" />',
    );
    expect(page.body.replace(/\s+/g, " ")).toContain(
      "@layer gwen { html, body { margin: 0; height: 100%; } }",
    );

    // A page of the game is served as it is written, with nothing of this head.
    for (const file of [".gwen/index.html", "index.html"]) {
      write(file, "<!doctype html><html><body><p>own page</p></body></html>");
      const own = (await get("/")).body;
      expect(own, file).toContain("own page");
      expect(own, file).not.toContain("@layer gwen");
    }
  });

  it("an inline script of the generated page still loads with a query string", async () => {
    write(
      ".gwen/index.html",
      `<!doctype html><html><body><script type="module">window.inline = "here";</script></body></html>`,
    );
    const get = await start();
    const page = await get("/?level=2");
    expect(page.status).toBe(200);
    // Same page, so the same script address: the query never enters a module id.
    expect(page.body).toBe((await get("/")).body);
    const src = /src="([^"]*html-proxy[^"]*)"/.exec(page.body)?.[1] ?? "/no-inline-script";
    // The page escapes the `&` of the attribute: a browser reads it back.
    const script = await get(src.replaceAll("&amp;", "&"));
    expect(script.type).toContain("javascript");
    expect(script.body).toContain('window.inline = "here"');
    // A request of Vite's own on the page path is not answered with the page.
    expect((await get("/index.html?html-proxy&index=0.js")).type).not.toContain("text/html");
  });

  it("under a base the generated page answers at the base with and without a query", async () => {
    const get = await start("/sub/");
    const page = await generatedPage(get, "/sub/");
    expect(page.body).toContain("@layer gwen");
    for (const path of ["/sub/index.html", "/sub/?level=2", "/sub/index.html?level=2"]) {
      expect(await get(path), path).toEqual(page);
    }
  });

  it("a base with no trailing slash has the generated page at the printed address", async () => {
    write(
      ".gwen/index.html",
      `<!doctype html><html><body><script type="module">window.inline = "here";</script></body></html>`,
    );
    for (const [option, base] of [
      ["/sub", "/sub"],
      ["https://cdn.x.io/g", "/g"],
    ] as const) {
      const get = await start(option);
      // Vite prints the base as it is written, and puts `/` after it in the addresses of the page.
      const page = await get(base);
      expect(page.status, base).toBe(200);
      expect(page.body, base).toContain(`src="${base}/@gwenjs/gwen-entry"`);
      expect(await get(`${base}?level=2`), base).toEqual(page);
      expect(await get(`${base}/`), base).toEqual(page);
      // The page of the root, as at the address with the slash: one address for its inline script.
      expect(page.body, base).toContain(`src="${base}/@id/__x00__/index.html?html-proxy`);
    }
  });

  it("a full URL base gives the generated page under its path", async () => {
    const get = await start("https://cdn.x.io/g/");
    const page = await generatedPage(get, "/g/");
    expect(await get("/g/index.html")).toEqual(page);
  });

  it("an inline script of the generated page loads under a base", async () => {
    write(
      ".gwen/index.html",
      `<!doctype html><html><body><script type="module">window.inline = "here";</script></body></html>`,
    );
    const get = await start("/sub/");
    const page = await get("/sub/?level=2");
    expect(page.status).toBe(200);
    const src = /src="([^"]*html-proxy[^"]*)"/.exec(page.body)?.[1] ?? "/no-inline-script";
    // The base once, then the address of the same page at the root.
    expect(src.replaceAll("&amp;", "&")).toBe("/sub/@id/__x00__/index.html?html-proxy&index=0.js");
    const script = await get(src.replaceAll("&amp;", "&"));
    expect(script.type).toContain("javascript");
    expect(script.body).toContain('window.inline = "here"');
  });

  it("a root or relative base serves the generated page at the root as before", async () => {
    for (const base of ["/", undefined, "./", ""]) {
      const get = await start(base);
      const page = await get("/");
      expect(page.status, `${base}`).toBe(200);
      expect(page.body, `${base}`).toContain(ENTRY);
      expect(await get("/index.html"), `${base}`).toEqual(page);
    }
    await generatedPage(await start("/sub/"), "/sub/");
  });

  it("under a base no other address gets the generated page", async () => {
    const get = await start("/sub/");
    await generatedPage(get, "/sub/");
    const others = ["/sub/missing.js", "/other/", "/sub", "/sub/index.html?html-proxy&index=0.js"];
    for (const path of others) {
      const { body } = await get(path);
      expect(body, path).not.toContain("@layer gwen");
      expect(body, path).not.toContain("gwen-entry");
    }
    for (const path of ["/", "/index.html"]) {
      expect(await get(path), path).toMatchObject({ status: 302, location: "/sub/" });
    }
  });

  it("under a base an own index.html is served by Vite", async () => {
    const get = await start("/sub/");
    await generatedPage(get, "/sub/");

    write("index.html", "<!doctype html><html><body><p>own page</p></body></html>");
    for (const path of ["/sub/", "/sub/index.html"]) {
      const own = await get(path);
      expect(own.status, path).toBe(200);
      expect(own.body, path).toContain("own page");
      expect(own.body, path).not.toContain("@layer gwen");
    }
  });
});
