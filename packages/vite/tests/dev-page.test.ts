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
let server: ViteDevServer | undefined;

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
  await server?.close();
  server = undefined;
  rmSync(root, { recursive: true, force: true });
});

/** A listening dev server of the project. Returns what reads one of its paths. */
async function start() {
  const started = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    optimizeDeps: { noDiscovery: true },
    server: { port: 0, preTransformRequests: false, watch: null },
    plugins: [...gwen(), withoutPrebundle()],
  });
  server = started;
  await started.listen();
  const address = started.httpServer?.address();
  if (typeof address !== "object" || address === null) throw new Error("no server address");
  return async (path: string) => {
    const answer = await fetch(`http://127.0.0.1:${address.port}${path}`);
    const type = answer.headers.get("content-type") ?? "";
    return { status: answer.status, type, body: await answer.text() };
  };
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
});
