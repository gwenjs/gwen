/**
 * One job of `node-fallback.test.ts` in a plain Node process: a hard config read three times, with
 * a save after the first read. It prints what each read gave, as JSON.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const job = JSON.parse(process.argv[2]);

// Node holds these before it reads the config: it asks its hooks nothing more for them.
for (const file of job.preload) await import(pathToFileURL(join(job.root, file)).href);

const { importUserFile } = await import("../../../src/two-step-import.ts");
const config = join(job.root, "gwen.config.ts");
const all = async () => (await importUserFile(config, (error) => error, { fresh: false })).all;

async function reads() {
  const read = [await all()];
  if (job.save !== undefined) {
    const saved = join(job.root, job.save);
    writeFileSync(saved, readFileSync(saved, "utf8").replace("5", "6"));
  }
  read.push(await all(), await all());
  return { read };
}

const result = await reads().catch((error) => ({ error: { message: String(error.message) } }));
process.stdout.write(`${JSON.stringify(result)}\n`);
process.exit(0);
