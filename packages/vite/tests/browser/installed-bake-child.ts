/**
 * Run by plain `node`, never inside Vitest or Playwright, which both load `@gwenjs/vite` from its
 * sources: here the built one builds and serves the game, so one copy of each package is loaded, as
 * in a real install. `argv[2]` is the request, a JSON file.
 * The answers are written to `argv[3]`. A request to `serve` prints the url and runs until killed.
 */

import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer, type Server } from "node:http";
import { join } from "node:path";
import type { GwenSourceTransform } from "@gwenjs/schema";
import { gwen } from "@gwenjs/vite";
import { build, createServer, preview, runnerImport, type Plugin, type ViteDevServer } from "vite";

export type Step =
  | {
      readonly kind: "build";
      /** A source `vite-plugin.ts` of physics3d whose unit bakes: `gwen.config.ts` has the option off. */
      readonly sources?: string;
    }
  | { readonly kind: "dev" }
  | { readonly kind: "move"; readonly from: string; readonly to: string };

export type Request =
  | { readonly root: string; readonly steps: readonly Step[] }
  | {
      readonly root: string;
      /** `built` previews a build of the game, `dev` runs the dev server. */
      readonly serve: "built" | "dev";
      /** Folders the dev server may read beside the game. */
      readonly allow: readonly string[];
    };

export interface Failure {
  readonly code: string;
  readonly message: string;
  readonly hint: string;
  /** The `cause` of the GWEN error: a thrown string, or what an `Error` says. */
  readonly cause: { readonly message: string; readonly code: string; readonly path: string };
}

export interface Answer {
  /** Output files of a build, or the baked files a dev server served. Content in base64. */
  readonly files: ReadonlyArray<{ readonly name: string; readonly data: string }>;
  readonly failure: Failure | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** The first GWEN error of physics3d or of vite in what the build or the server threw. */
function gwenError(thrown: unknown): Record<string, unknown> | undefined {
  const seen = new Set<unknown>();
  const queue: unknown[] = [thrown];
  for (let at = 0; at < queue.length; at += 1) {
    const current = queue[at];
    if (!isRecord(current) || seen.has(current)) continue;
    seen.add(current);
    if (/^[A-Z0-9]+:[A-Z_]+$/.test(text(current["code"]))) return current;
    const nested = current["errors"];
    queue.push(current["cause"], ...(Array.isArray(nested) ? nested : []));
  }
  return undefined;
}

function failureOf(thrown: unknown): Failure {
  const found = gwenError(thrown);
  if (found === undefined) throw thrown;
  const cause = found["cause"];
  const detail = isRecord(cause) ? cause : {};
  return {
    code: text(found["code"]),
    message: text(found["message"]),
    hint: text(found["hint"]),
    cause: {
      message: typeof cause === "string" ? cause : text(detail["message"]),
      code: text(detail["code"]),
      path: text(detail["path"]),
    },
  };
}

/** Registers the bake unit of the source file into the pipeline of `gwen()`. */
async function bakeFromSources(plugins: readonly Plugin[], sources: string): Promise<void> {
  const loaded = await runnerImport<{ bvhPrebakeTransform: GwenSourceTransform }>(sources);
  const api: unknown = plugins.find((plugin) => plugin.name === "gwen:transform-pipeline")?.api;
  const register = isRecord(api) ? api["registerKit"] : undefined;
  if (typeof register !== "function") throw new Error("registerKit is absent from the pipeline");
  register.call(api, loaded.module.bvhPrebakeTransform);
}

async function buildGame(root: string, sources?: string): Promise<Answer["files"]> {
  const plugins = gwen({ root });
  if (sources !== undefined) await bakeFromSources(plugins, sources);
  const result = await build({
    root,
    configFile: false,
    logLevel: "silent",
    plugins,
    build: { write: false, minify: false },
    server: { host: "127.0.0.1" },
  });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((group) =>
    "output" in group ? group.output : [],
  );
  return outputs.map((item) => ({
    name: item.fileName,
    data: Buffer.from(item.type === "chunk" ? item.code : item.source).toString("base64"),
  }));
}

function listen(server: ViteDevServer): Promise<{ http: Server; url: string }> {
  const http = createHttpServer(server.middlewares);
  return new Promise((done, fail) => {
    http.on("error", fail);
    http.listen(0, "127.0.0.1", () => {
      const address = http.address();
      if (typeof address !== "object" || address === null) fail(new Error("no address"));
      else done({ http, url: `http://127.0.0.1:${address.port}/` });
    });
  });
}

/** Transforms the scene, then fetches each baked file its code names. */
async function serveGame(root: string): Promise<Answer["files"]> {
  const server = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    appType: "custom",
    plugins: gwen({ root }),
    server: { host: "127.0.0.1", middlewareMode: true, hmr: false },
  });
  let http: Server | undefined;
  try {
    const listening = await listen(server);
    http = listening.http;
    const result = await server.transformRequest("/src/scenes/main.ts");
    const names = new Set((result?.code ?? "").match(/bvh-[0-9a-f]{8}\.bin/g) ?? []);
    const files: Array<{ name: string; data: string }> = [];
    for (const name of names) {
      const response = await fetch(`${listening.url}${name}`);
      if (!response.ok) throw new Error(`${name}: ${response.status}`);
      files.push({ name, data: Buffer.from(await response.arrayBuffer()).toString("base64") });
    }
    return files;
  } finally {
    http?.close();
    await server.close();
  }
}

async function run(root: string, steps: readonly Step[]): Promise<Answer[]> {
  const answers: Answer[] = [];
  for (const step of steps) {
    if (step.kind === "move") {
      renameSync(step.from, step.to);
      continue;
    }
    try {
      const files =
        step.kind === "build" ? await buildGame(root, step.sources) : await serveGame(root);
      answers.push({ files, failure: null });
    } catch (thrown) {
      answers.push({ files: [], failure: failureOf(thrown) });
    }
  }
  return answers;
}

/** A real server for a browser, on a port of its own. */
async function open(
  root: string,
  serve: "built" | "dev",
  allow: readonly string[],
): Promise<string> {
  const host = "127.0.0.1";
  if (serve === "built") {
    await build({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: gwen({ root }),
      server: { host },
    });
    const server = await preview({
      root,
      configFile: false,
      logLevel: "silent",
      preview: { host, port: 0 },
    });
    return server.resolvedUrls?.local[0] ?? "";
  }
  const server = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: gwen({ root }),
    cacheDir: join(root, "node_modules", ".vite"),
    optimizeDeps: { include: ["@gwenjs/app", "@gwenjs/physics3d"] },
    server: { host, port: 0, forwardConsole: false, fs: { allow: [root, ...allow] } },
  });
  await server.listen();
  const address = server.httpServer?.address();
  return typeof address === "object" && address !== null ? `http://${host}:${address.port}/` : "";
}

const [, , requestFile = "", answerFile = ""] = process.argv;
const request: Request = JSON.parse(readFileSync(requestFile, "utf8"));
if ("serve" in request) {
  process.stdout.write(`${await open(request.root, request.serve, request.allow)}\n`);
} else {
  writeFileSync(answerFile, JSON.stringify(await run(request.root, request.steps)));
  // A dev server can leave a handle open.
  process.exit(0);
}
