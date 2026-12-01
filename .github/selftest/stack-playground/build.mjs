// Builds the playground the way the example harness does: no CLI, the gwen() plugin and a generated .gwen/index.html.
import { gwen } from "@gwenjs/vite";
import { mkdirSync, renameSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { build } from "vite";

const ENTRY_TAG = '<script type="module" src="/@gwenjs/gwen-entry"></script>';
mkdirSync(".gwen", { recursive: true });
writeFileSync(
  ".gwen/index.html",
  `<!doctype html>\n<html>\n  <body>\n    ${ENTRY_TAG}\n  </body>\n</html>\n`,
);
rmSync("dist", { recursive: true, force: true });
await build({
  root: process.cwd(),
  configFile: false,
  plugins: [
    gwen({ optimizer: true }),
    {
      name: "stack-playground:strip-entry-tag",
      apply: "build",
      transformIndexHtml: { order: "post", handler: (html) => html.replace(ENTRY_TAG, "") },
    },
  ],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: { input: { index: ".gwen/index.html" } },
  },
});
renameSync("dist/.gwen/index.html", "dist/index.html");
rmdirSync("dist/.gwen");
