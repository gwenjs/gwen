/**
 * One job of `node-fallback-load.test.ts` in a plain Node process. It prints, as JSON, what the job
 * `got`, how many `load` hooks `@gwenjs/app` `registered` and how many are `left` after it.
 */

import { rmSync, writeFileSync } from "node:fs";
import module, { createRequire, syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const job = JSON.parse(process.argv[2]);
/** An address of the folder, that can end with a query. */
const at = (file) => new URL(file, pathToFileURL(join(job.root, "/"))).href;
const require = createRequire(join(job.root, "x.js"));

// A count around the real `registerHooks`: the `load` hooks given, less those taken away.
const real = module.registerHooks;
let registered = 0;
let left = 0;
/** Takes away the hooks of the sources: their `load` would stay, and break an old Node. */
let dropSources;
module.registerHooks = (hooks) => {
  const held = real(hooks);
  if (dropSources === undefined) dropSources = () => held.deregister();
  if (dropSources === undefined || !hooks.load) return held;
  registered += 1;
  left += 1;
  return {
    deregister() {
      left -= 1;
      held.deregister();
    },
  };
};
syncBuiltinESMExports();

await import(job.register);
registered = 0;
left = 0;
// The old side: `@gwenjs/app` reads the version of Node at its registration.
if (job.old) {
  const versions = { ...process.versions, node: "22.18.0" };
  Object.defineProperty(process, "versions", { value: versions });
}
const { importUserFile } = await import("../../../src/two-step-import.ts");
dropSources();

const turn = () => new Promise((done) => setTimeout(done, 20));
const settle = async (run) => {
  try {
    return await run();
  } catch (error) {
    return { code: error.code, message: String(error.message) };
  }
};
const values = async (...files) =>
  (await Promise.all(files.map((file) => import(at(file))))).map((read) => read.v);
const write = async (file, text) => {
  // A later time of the file, whatever the grain of the clock of the file system.
  await turn();
  writeFileSync(join(job.root, file), text);
};
/** A hook registered after the one of `@gwenjs/app`: it sees the address first. */
const later = (change) =>
  real({ resolve: (specifier, context, next) => change(next(specifier, context)) });
const deletes = (name) => {
  let done = false;
  later((found) => {
    if (!done && found.url.endsWith(name)) {
      done = true;
      rmSync(fileURLToPath(found.url));
    }
    return found;
  });
};

const jobs = {
  "cjs requires esm": async () => (await import(at("re.cjs"))).default.n,
  "cjs requires json": async () => {
    require("./data.json");
    return (await import(at("cj.cjs"))).default.n;
  },
  entry: async () => (await import(at(job.file))).v,
  async "kit beside"() {
    require("./node_modules/kit/data.json");
    const reads = await Promise.all(job.files.map((file) => import(at(file))));
    return reads.map((read) => read.v ?? read.default.n);
  },
  async "at once"() {
    const parent = await values("both.ts");
    const two = await values("h3.ts", "h4.ts");
    const [one, same] = await Promise.all([import(at("h5.ts")), import(at("h5.ts"))]);
    return { parent, two, same: one === same, ran: [...globalThis.ran].sort() };
  },
  async required() {
    const first = require("./h1.ts").v;
    const again = require("./h1.ts").v;
    const ran = [...globalThis.ran];
    const imported = (await import(at("h2.ts"))).v;
    const afterImport = require("./h2.ts").v;
    delete require.cache[require.resolve("./h1.ts")];
    const afterDelete = require("./h1.ts").v;
    const { v, w } = require("./outer.ts");
    const below = [v, w];
    return { first, again, ran, imported, afterImport, afterDelete, below };
  },
  async throws() {
    const bad = await settle(async () => import(at("bad.ts")));
    const boom = await settle(async () => import(at("boom.ts")));
    return { bad: bad.message, boom: boom.message };
  },
  async "only resolved"() {
    import.meta.resolve(at("h1.ts"));
    require.resolve("./h2.ts");
    await turn();
    const resolved = left;
    const given = (await settle(async () => import(at("up.ts")))).code;
    await turn();
    const idle = left;
    const read = [(await import(at("h1.ts"))).v, require("./h2.ts").v, ...(await values("h3.ts"))];
    return { resolved, given, idle, read };
  },
  async twice() {
    const read = await values("h1.ts");
    const first = registered;
    read.push(...(await values("h1.ts")));
    const imported = registered - first;
    read.push(require("./h1.ts").v);
    const required = registered - first - imported;
    // Read first by a `require`: its code ran, so its `import()` adds no hook.
    require("./h2.ts");
    const before = registered;
    read.push(...(await values("h2.ts")));
    return { read, imported, required, afterRequire: registered - before };
  },
  async query() {
    const atOnce = await values("q.ts?a", "q.ts?b");
    const inTurn = [...(await values("r.ts?a")), ...(await values("r.ts?b"))];
    let count = 0;
    later((found) =>
      /\/(s|u)\.ts$/.test(found.url) ? { ...found, url: `${found.url}?t=${++count}` } : found,
    );
    const added = await values("s.ts", "s.ts");
    added.push(...(await values("u.ts")), ...(await values("u.ts")));
    return { atOnce, inTurn, added, count };
  },
  async deleted() {
    deletes("/gone.ts");
    return (await settle(async () => import(at("gone.ts")))).code;
  },
  "other hook": async () => values("other.ts", "h1.ts"),
  /** A hook added after the first read that answers and does not call the next one. */
  async "answered alone"() {
    real({
      resolve: (specifier, context, next) =>
        specifier === "alone:h1"
          ? { url: at("h1.ts"), shortCircuit: true }
          : next(specifier, context),
    });
    return (await import("alone:h1")).v;
  },
  /** A refused file whose dependency is missing, then made: Node can ask its `load` again. */
  async "dependency made"() {
    const first = (await settle(async () => import(at("late.ts")))).code;
    await write("dep.ts", "export const x: number = 4;\n");
    const second = await settle(async () => (await import(at("late.ts"))).v);
    return { first, second: second.code ?? second };
  },
  /** A `require` that fails at its link keeps nothing: the `import()` after it reads the file. */
  async "required then imported"() {
    // A hook above ours that takes the query away: the `load` gets another address.
    later((found) => ({ ...found, url: found.url.replace(/\?q$/, "") }));
    const fails = async (file) => (await settle(async () => require(file))).code;
    const failed = [];
    for (const file of ["late", "saved", "below", "outer"])
      failed.push(await fails(`./${file}.ts`));
    await write("dep.ts", "export const x: number = 4;\n");
    await write("saved.ts", "enum E { x = 5 }\nexport const v: number = E.x;\n");
    const read = [];
    for (const file of ["late.ts", "saved.ts", "asked.ts", "under.ts"]) {
      const told = await settle(async () => (await import(at(file))).v);
      read.push(told.code ?? told);
    }
    return { failed, read };
  },
  /** A refused file that jiti cannot transform, imported twice, then saved as one it can. */
  async "failed then saved"() {
    const told = [];
    const read = async (file) => {
      const got = await settle(async () => (await import(at(file))).v);
      // The error of jiti says the path of the file that it cannot transform.
      const path = got.message?.match(/jiti cannot transform \S*\/(\w+\.ts):/)?.[1];
      told.push(path ?? got.code ?? got);
    };
    await read("bad.ts");
    await read("bad.ts");
    await read("over.ts");
    for (const file of ["bad.ts", "under.ts"]) {
      await write(file, "enum E { x = 5 }\nexport const v: number = E.x;\n");
    }
    await read("bad.ts");
    await read("under.ts");
    return told;
  },
  async changed() {
    const fails = (file) => settle(async () => require(file)).then((told) => told.message !== "");
    const failed = [await fails("./syntax.ts"), await fails("./jiti.ts")];
    deletes("/gone.ts");
    failed.push(await fails("./gone.ts"));
    import.meta.resolve(at("plain.ts"));
    for (const file of ["syntax.ts", "jiti.ts", "gone.ts", "plain.ts"]) {
      await write(file, "enum E { x = 5 }\nexport const v: number = E.x;\n");
    }
    const read = ["./syntax.ts", "./jiti.ts", "./gone.ts"].map((file) => require(file).v);
    return { failed, read: [...read, ...(await values("plain.ts"))] };
  },
};

// Registered before the config is read, so under the `load` hook of `@gwenjs/app`.
if (job.run === "other hook") {
  real({
    load: (url, context, next) =>
      url.endsWith("/other.ts")
        ? { format: "module", source: 'export const v = "other";', shortCircuit: true }
        : next(url, context),
  });
}
await importUserFile(join(job.root, "gwen.config.ts"), (error) => error, { fresh: false });
const got = await settle(jobs[job.run]);
await turn();
process.stdout.write(`${JSON.stringify({ got, left, registered })}\n`);
process.exit(0);
