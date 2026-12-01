// Opens the built playground in Chromium and checks that the satellites run together in one engine.
import { chromium } from "@playwright/test";
import { createReadStream, existsSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm" };
const root = join(process.cwd(), "dist");
const server = createServer((req, res) => {
  const name = normalize(req.url === "/" ? "/index.html" : (req.url ?? "").split("?")[0]);
  const file = join(root, name);
  if (!file.startsWith(root) || !existsSync(file)) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
  createReadStream(file).pipe(res);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const url = `http://127.0.0.1:${server.address().port}/`;
const failures = [];
const expect = (ok, message) => ok || failures.push(message);
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const logs = [];
  page.on("console", (m) => m.type() === "error" && logs.push(m.text()));
  page.on("pageerror", (e) => logs.push(e.message));
  await page.goto(url);
  await page.waitForFunction(() => window.__stackProbe !== undefined, undefined, {
    timeout: 10_000,
  });
  const read = () =>
    page.evaluate(() => ({
      probe: window.__stackProbe.snapshot(),
      layers: [...document.querySelectorAll("[data-gwen-layer]")].map((n) => n.dataset.gwenLayer),
      marker: document.querySelector("[data-stack-marker]")?.parentElement?.style.transform ?? null,
    }));
  await page.waitForFunction(
    () => document.querySelector("[data-stack-marker]")?.parentElement?.style.transform,
  );
  const first = await read();
  await page.waitForTimeout(500);
  const second = await read();
  expect(
    second.probe.frames > first.probe.frames,
    `frames did not advance: ${first.probe.frames} -> ${second.probe.frames}`,
  );
  expect(second.probe.state === "running", `engine state is ${second.probe.state}`);
  expect(second.layers.includes("renderer:html:hud"), `no html layer: ${second.layers}`);
  expect(second.layers.includes("renderer:three:world"), `no three layer: ${second.layers}`);
  expect(
    first.marker !== null && second.marker !== null && first.marker !== second.marker,
    `the html element did not move: ${first.marker} -> ${second.marker}`,
  );
  for (const name of ["renderer:html", "renderer:three", "assets"])
    expect(second.probe.services.includes(name), `service ${name} absent`);
  expect(
    logs.length === 0 && second.probe.errors.length === 0,
    `errors: ${[...logs, ...second.probe.errors].join(" | ")}`,
  );
  console.log(JSON.stringify({ first, second, logs }, null, 2));
} finally {
  await browser.close();
  server.close();
}
if (failures.length > 0) {
  console.error(`STACK_PLAYGROUND:SMOKE_FAILED\n${failures.join("\n")}`);
  process.exit(1);
}
console.log("STACK_PLAYGROUND:SMOKE_OK");
