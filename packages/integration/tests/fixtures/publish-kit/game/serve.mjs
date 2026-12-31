// A dev server of the game that serves the kit itself, and runs the module of the game that
// calls the check.
import { gwen } from "@gwenjs/vite";
import { createServer, createServerModuleRunner } from "vite";

const root = process.cwd();
const server = await createServer({
  configFile: false,
  root,
  logLevel: "warn",
  appType: "custom",
  plugins: gwen({ root }),
  optimizeDeps: { noDiscovery: true },
  ssr: { noExternal: ["@publish-kit/drops"] },
  server: { middlewareMode: true, ws: false, watch: null },
});
const runner = createServerModuleRunner(server.environments.ssr);
try {
  await runner.import("/src/check.ts");
} finally {
  await runner.close();
  await server.close();
}
