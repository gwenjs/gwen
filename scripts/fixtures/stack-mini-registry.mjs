/**
 * Test support for the stack harness: a small npm registry and a throw-away user for pnpm.
 * Imported, `startRegistry` serves in this process. Run, it stands in for Verdaccio: it takes the port from
 * `--listen` or from the config.json of withRegistry, and `--report <file>` receives its port and the
 * cache folder its environment names.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);

/** A GET log in `requests`; `add` publishes without HTTP, so a blocked event loop cannot deadlock it. */
export async function startRegistry(port = 0) {
  const documents = new Map();
  const tarballs = new Map();
  const requests = [];
  let url = "";
  const add = (manifest, data, tag = "latest") => {
    const { name, version } = manifest;
    const file = `${name}/-/${basename(name)}-${version}.tgz`;
    const document = documents.get(name) ?? { name, "dist-tags": {}, versions: {} };
    const integrity = `sha512-${createHash("sha512").update(data).digest("base64")}`;
    document.versions[version] = { ...manifest, dist: { tarball: `${url}${file}`, integrity } };
    document["dist-tags"][tag] = version;
    documents.set(name, document);
    tarballs.set(file, data);
  };
  const server = createServer((request, response) => {
    const path = decodeURIComponent(request.url ?? "/").slice(1);
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      const send = (status, body) => response.writeHead(status).end(JSON.stringify(body));
      if (path === "-/ping") return send(200, {});
      if (path.startsWith("-/user/")) return send(201, { token: "mini" });
      if (request.method === "PUT") {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        const data = Buffer.from(Object.values(body._attachments)[0].data, "base64");
        for (const [tag, version] of Object.entries(body["dist-tags"])) {
          add(body.versions[version], data, tag);
        }
        return send(201, { ok: true });
      }
      requests.push(path);
      if (tarballs.has(path)) return response.end(tarballs.get(path));
      if (documents.has(path)) return send(200, documents.get(path));
      return send(404, {});
    });
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${server.address().port}/`;
  const close = () =>
    new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections();
    });
  return { url, requests, add, close };
}

/** Writes `<dir>/<file>` holding `manifest` and an index.js that exports `body`. */
export function packTarball(dir, file, manifest, body = "") {
  const source = mkdtempSync(join(dir, "pack-"));
  mkdirSync(join(source, "package"));
  writeFileSync(join(source, "package", "package.json"), JSON.stringify(manifest));
  writeFileSync(join(source, "package", "index.js"), `module.exports = "${body}";\n`);
  const packed = spawnSync("tar", ["-czf", join(dir, file), "-C", source, "package"]);
  if (packed.status !== 0) throw new Error(`tar failed: ${packed.stderr}`);
  return join(dir, file);
}

export function writeProject(dir, dependencies = {}) {
  mkdirSync(dir, { recursive: true });
  const manifest = { name: basename(dir), version: "0.0.0", private: true, dependencies };
  writeFileSync(join(dir, "package.json"), `${JSON.stringify(manifest)}\n`);
  return dir;
}

/** The installed index.js of `name` in `dir`. */
export function installed(dir, name) {
  return readFileSync(join(dir, "node_modules", name, "index.js"), "utf8").split('"')[1];
}

/** The loopback registries (`127.0.0.1+<port>`) a pnpm cache folder has metadata for. */
export function cachedPorts(cacheDir) {
  const ports = new Set();
  for (const entry of readdirSync(cacheDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    for (const name of readdirSync(join(cacheDir, entry.name))) {
      if (name.startsWith("127.0.0.1+")) ports.add(name.slice("127.0.0.1+".length));
    }
  }
  return [...ports];
}

/** An executable for `GWEN_STACK_VERDACCIO`, and the report file it writes. */
export function verdaccioStandIn(dir) {
  const bin = join(dir, "verdaccio");
  const report = join(dir, "report.json");
  const script = `#!/bin/sh\nexec "${process.execPath}" "${SELF}" --report "${report}" "$@"\n`;
  writeFileSync(bin, script, { mode: 0o755 });
  return { bin, report };
}

/** Like spawnSync, without blocking the event loop the in-process registry answers on. */
export function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, options);
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.once("error", reject);
    child.once("close", (status) => resolve({ status, output }));
  });
}

/**
 * `fn` runs as a user of its own: cache, store and home are temporary, npm is one local registry.
 * @param {(user: { dir: string, cache: string, npm: Awaited<ReturnType<typeof startRegistry>> }) => unknown} fn
 */
export async function asUser(fn) {
  const dir = mkdtempSync(join(tmpdir(), "gwen-stack-user-"));
  const saved = { ...process.env };
  const npm = await startRegistry();
  try {
    delete process.env.npm_config_cache_dir;
    Object.assign(process.env, {
      HOME: dir,
      XDG_CACHE_HOME: join(dir, "xdg-cache"),
      XDG_CONFIG_HOME: join(dir, "xdg-config"),
      XDG_DATA_HOME: join(dir, "xdg-data"),
      XDG_STATE_HOME: join(dir, "xdg-state"),
      npm_config_store_dir: join(dir, "store"),
      npm_config_cache: join(dir, "npm-cache"),
      npm_config_registry: npm.url,
      // CI's pnpm is newer than a fixture's packageManager: it must not try to download that one.
      npm_config_manage_package_manager_versions: "false",
    });
    const cache = join(dir, "xdg-cache", "pnpm");
    mkdirSync(cache, { recursive: true });
    await fn({ dir, cache, npm });
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
    await npm.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] === SELF) {
  const flag = (name) => process.argv[process.argv.indexOf(name) + 1];
  const listen = process.argv.includes("--listen")
    ? flag("--listen")
    : JSON.parse(readFileSync("config.json", "utf8")).listen;
  const port = Number(listen.split(":")[1]);
  if (process.argv.includes("--report")) {
    const report = { port: String(port), cacheDir: process.env.npm_config_cache_dir };
    writeFileSync(flag("--report"), JSON.stringify(report));
  }
  await startRegistry(port);
}
