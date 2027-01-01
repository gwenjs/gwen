/**
 * One job of `node-fallback.test.ts` in a plain Node process: two dev servers at once, each on its
 * game. It prints, as JSON, how many `load` hooks of `@gwenjs/app` it saw and how many are left.
 */

import module, { syncBuiltinESMExports } from "node:module";

const job = JSON.parse(process.argv[2]);

// A count around the real `registerHooks`. The hooks of the sources, given by `--import`, are not in
// it.
const real = module.registerHooks;
let registered = 0;
let left = 0;
module.registerHooks = (hooks) => {
  const held = real(hooks);
  if (!hooks.load) return held;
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

// The old side: `@gwenjs/app` reads the version of Node at its registration.
if (job.old) {
  const versions = { ...process.versions, node: "22.18.0" };
  Object.defineProperty(process, "versions", { value: versions });
}

const { createServer } = await import("vite");
const { gwen } = await import("@gwenjs/vite");
const { gwenSourceAliases } = await import("../../../../../vitest.aliases.ts");

async function served(root) {
  const dev = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: [gwen()],
    resolve: { alias: gwenSourceAliases() },
    optimizeDeps: { noDiscovery: true },
    server: { host: "127.0.0.1", middlewareMode: true, watch: null },
  });
  try {
    await dev.transformRequest("/src/scenes/main.ts");
  } finally {
    await dev.close();
  }
}

let error;
try {
  await Promise.all(job.roots.map(served));
} catch (failed) {
  error = String(failed.message);
}
await new Promise((done) => setTimeout(done, 20));
process.stdout.write(`${JSON.stringify({ error, registered, left })}\n`);
process.exit(0);
