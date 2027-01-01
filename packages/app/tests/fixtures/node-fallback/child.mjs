/** One job of `node-fallback.test.ts` in a plain Node process. It prints its result, as JSON. */

import { cpSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import module, { createRequire, syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const job = JSON.parse(process.argv[2]);
const SOURCES = fileURLToPath(new URL("../../../src/", import.meta.url));
const at = (file) => pathToFileURL(join(job.root, file)).href;

let registered = 0;
const register = module.registerHooks;
module.registerHooks = (hooks) => {
  registered += 1;
  return register(hooks);
};
syncBuiltinESMExports();

/** `importUserFile` of the sources at `folder`. */
const reader = async (folder) =>
  (await import(pathToFileURL(join(folder, "two-step-import.ts")).href)).importUserFile;

/** Registers the hook: the first read of a file of the user. */
const ready = async (folder = SOURCES) =>
  (await reader(folder))(join(job.root, "ready.ts"), (error) => error);

const thrown = (error) => ({ message: String(error.message), stack: String(error.stack) });

/** A value as JSON. A function whose export starts with `call` is called. */
async function describe(value, depth = 0) {
  if (typeof value === "function") return "function";
  if (typeof value !== "object" || value === null) return value === undefined ? "undefined" : value;
  if (depth > 2) return "object";
  if (Array.isArray(value)) return Promise.all(value.map((each) => describe(each, depth + 1)));
  const out = {};
  for (const key of Object.keys(value).sort()) {
    const member = value[key];
    out[key] = await describe(
      key.startsWith("call") ? await member() : member,
      key.startsWith("call") ? 0 : depth + 1,
    );
  }
  return out;
}

const settle = async (run) => {
  try {
    return await run();
  } catch (error) {
    return { error: thrown(error) };
  }
};

const jobs = {
  /** Each file read by Node, then by jiti alone. */
  async shapes() {
    await ready();
    const { createJiti } = createRequire(join(SOURCES, "x.js"))("jiti");
    const jiti = createJiti(at("ready.ts"), { fsCache: false });
    const node = {};
    const byJiti = {};
    for (const file of job.files) {
      node[file] = await settle(async () => describe(await import(at(file))));
      byJiti[file] = await settle(async () => describe(await jiti.import(join(job.root, file))));
    }
    return { node, byJiti };
  },
  /** The error of the `import()` of each file, and of the call of its `fail`. */
  async errors() {
    await ready();
    const errors = {};
    for (const file of job.files) {
      errors[file] = await settle(async () => {
        const read = await import(at(file));
        read.fail?.();
        return { read: await describe(read) };
      });
    }
    return { errors };
  },
  /** Another hook, under ours, refuses a relative specifier that has a `.ts` file. */
  async refused() {
    register({
      resolve(specifier, context, next) {
        if (specifier === "./x.js") throw new Error("another hook");
        return next(specifier, context);
      },
    });
    await ready();
    return { read: await describe(await import(at("a.ts"))) };
  },
  /** A hard config, read again after a save, with its imports loaded before the hook. */
  async preloaded() {
    for (const file of ["settings.ts", "named.ts"]) await import(at(file));
    const read = await reader(SOURCES);
    const config = join(job.root, "gwen.config.ts");
    const all = async () => (await read(config, (error) => error, { fresh: false })).all;
    const before = await all();
    const saved = join(job.root, job.files[0]);
    writeFileSync(saved, readFileSync(saved, "utf8").replace("5", "6"));
    return { read: [before, await all()] };
  },
  /** Two copies of the package in this process. */
  async copies() {
    symlinkSync(join(SOURCES, "../node_modules"), join(job.root, "node_modules"));
    const folders = ["one", "two"].map((name) => join(job.root, name, "packages/app/src"));
    for (const folder of folders) cpSync(SOURCES, folder, { recursive: true });
    for (const folder of folders) await reader(folder);
    const imported = registered;
    for (const folder of folders) await ready(folder);
    const read = await settle(async () => describe(await import(at("hard.ts"))));
    return { imported, registered, read };
  },
};

process.stdout.write(`${JSON.stringify(await settle(jobs[job.run]))}\n`);
process.exit(0);
