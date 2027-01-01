/**
 * One job of `node-fallback.test.ts` in a plain Node process: a hard config read, a save of
 * `job.save`, then read again. It prints, as JSON, the files the walk of `withNamed` read and what
 * each read gave: its `all`, and what each lazy `import()` of `late` gave, run after the read.
 */

import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const job = JSON.parse(process.argv[2]);
/** The packages of `@gwenjs/`, linked from their sources. */
const FRAMEWORK = fileURLToPath(new URL("../../../../", import.meta.url));

// A count around the real `readFileSync`: the reads the walk asks for, and no other.
const walked = new Set();
const real = fs.readFileSync;
fs.readFileSync = (path, ...rest) => {
  if (new Error().stack.split("\n")[2]?.includes("withNamed")) walked.add(String(path));
  return real(path, ...rest);
};
syncBuiltinESMExports();

// Node holds these before it reads the config.
await import(pathToFileURL(join(job.root, "held.ts")).href);

const { importUserFile } = await import("../../../src/two-step-import.ts");
const config = join(job.root, "gwen.config.ts");
async function values() {
  const { all, late } = await importUserFile(config, (error) => error, { fresh: false });
  return [all, await Promise.all(late.map((each) => each()))];
}

async function reads() {
  const read = [await values()];
  const files = [...walked];
  const saved = join(job.root, job.save);
  fs.writeFileSync(saved, real(saved, "utf8").replace("5", "6"));
  read.push(await values());
  return {
    framework: files.filter((file) => file.startsWith(FRAMEWORK)).length,
    walked: files
      .filter((file) => !file.startsWith(FRAMEWORK))
      .map((file) => relative(job.root, file))
      .sort(),
    read,
  };
}

const result = await reads().catch((error) => ({ error: { message: String(error.message) } }));
process.stdout.write(`${JSON.stringify(result)}\n`);
process.exit(0);
