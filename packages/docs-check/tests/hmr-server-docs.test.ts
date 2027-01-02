import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFences } from "../src/fences.js";
import { checkFence } from "../src/snippets.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const PAGES = [
  { file: "docs/api/errors.md", silent: "No function in `@gwenjs/vite` sends this code" },
  { file: "docs/fr/api/errors.md", silent: "Aucune fonction de `@gwenjs/vite` n'envoie ce code" },
] as const;

/** The section of one code: from its anchor to the next `### ` heading. */
function sectionOf(page: string, anchor: string): string {
  const start = page.indexOf(`{#${anchor}}`);
  expect(start, `anchor ${anchor}`).toBeGreaterThanOrEqual(0);
  const end = page.indexOf("\n### ", start);
  return page.slice(start, end === -1 ? undefined : end);
}

describe("the reload codes the dev server sends", () => {
  it.each(PAGES)("$file names the sender of each server code", ({ file, silent }) => {
    const page = readFileSync(path.join(repoRoot, file), "utf8");
    for (const [anchor, sender] of [
      ["vite-hmr-file-list-changed", "packages/vite/src/hmr/server.ts"],
      ["vite-hmr-scene-set-changed", "packages/vite/src/index.ts"],
      ["vite-hmr-module-changed", "packages/vite/src/hmr/server.ts"],
      ["vite-hmr-config-changed", "packages/vite/src/index.ts"],
    ] as const) {
      const section = sectionOf(page, anchor);
      expect(section, anchor).toContain(sender);
      expect(section, anchor).not.toContain(silent);
    }
  });
});

const WASM_PAGES = [
  { file: "docs/api/errors.md", reserved: "No current code path sends it" },
  { file: "docs/fr/api/errors.md", reserved: "Aucun chemin de code actuel ne l'envoie" },
] as const;

describe("the WASM reload code", () => {
  it.each(WASM_PAGES)("$file names the sender and the node_modules limit", ({ file, reserved }) => {
    const page = readFileSync(path.join(repoRoot, file), "utf8");
    const section = sectionOf(page, "vite-hmr-wasm-rebuilt");
    expect(section).toContain("packages/vite/src/hmr/wasm.ts");
    expect(section).toContain("node_modules");
    expect(section).not.toContain(reserved);
  });
});

function pageText(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

const BOTH = (file: string): readonly string[] => [`docs/${file}`, `docs/fr/${file}`];

/** The `VITE:HMR_*` codes the package declares. */
function hmrCodes(): string[] {
  const source = pageText("packages/vite/src/errors.generated.ts");
  return [...source.matchAll(/"(VITE:HMR_[A-Z_]+)"/g)].flatMap((match) =>
    match[1] === undefined ? [] : [match[1]],
  );
}

describe("the hot reload pages", () => {
  it.each(BOTH("kit/custom-plugin.md"))(
    "%s documents plugin hot state with a fence that compiles",
    (file) => {
      const page = pageText(file);
      const fence = extractFences(page, file).find((item) => item.code.includes("hot:"));
      expect(fence?.tag).toBe("check");
      if (fence === undefined) return;
      expect(checkFence(fence)).toBeNull();
      expect(page).toContain("GwenPluginHot");
      expect(page).toContain("hot state not restored");
      expect(page).toContain("VITE:HMR_FILE_LIST_CHANGED");
      expect(page).toContain("VITE:HMR_PLUGIN_IN_USE");
    },
  );

  it.each(BOTH("kit/custom-plugin.md"))(
    "%s no longer says a plugin edit or a scene needs a reload or a restart",
    (file) => {
      const page = pageText(file);
      expect(page).not.toContain("triggers a full page reload");
      expect(page).not.toContain("déclenche un rechargement complet");
      expect(page).not.toContain("as for scenes");
      expect(page).not.toContain("comme pour les scènes");
    },
  );

  it.each([
    ...BOTH("kit/custom-plugin.md").map((file) => ({ file, paragraphs: 2 })),
    ...BOTH("api/kit.md").map((file) => ({ file, paragraphs: 1 })),
  ])("$file lists hot among the keys a plugin may declare", ({ file, paragraphs }) => {
    const listing = pageText(file)
      .split("\n\n")
      .filter(
        (paragraph) =>
          paragraph.includes("`teardown`") &&
          paragraph.includes("`onError`") &&
          paragraph.includes("`requires`"),
      );
    expect(listing).toHaveLength(paragraphs);
    for (const paragraph of listing) expect(paragraph).toContain("`hot`");
  });

  it.each(BOTH("kit/custom-module.md"))("%s names both restart codes and the npm limit", (file) => {
    const page = pageText(file);
    expect(page).toContain("VITE:HMR_MODULE_CHANGED");
    expect(page).toContain("VITE:HMR_CONFIG_CHANGED");
    expect(page).toContain("node_modules");
  });

  it.each([
    ["docs/api/vite.md", "The server sends five codes. The page raises the other six."],
    ["docs/fr/api/vite.md", "Le serveur envoie cinq codes. La page lève les six autres."],
  ])("%s counts the page codes of its table in its sentence", (file, sentence) => {
    const lines = pageText(file).split("\n");
    const server = lines.filter(
      (line) => /^\| \[`VITE:HMR_\w+`\]/.test(line) && /\| Serv(?:er|eur)\./.test(line),
    );
    const page = lines.filter(
      (line) => /^\| \[`VITE:HMR_\w+`\]/.test(line) && /\| Page\./.test(line),
    );
    expect([server.length, page.length]).toEqual([5, 6]);
    expect(pageText(file)).toContain(sentence);
  });

  it.each(BOTH("api/vite.md"))(
    "%s lists every reload code and no longer says hot-reload",
    (file) => {
      const page = pageText(file);
      const codes = hmrCodes();
      expect(codes).toHaveLength(11);
      for (const code of codes) expect(page, code).toContain(code);
      expect(page).not.toContain("hot-reload");
    },
  );

  it.each(BOTH("essentials/scenes.md"))(
    "%s says a scene file added or removed reloads the page",
    (file) => {
      const page = pageText(file);
      expect(page).toContain("VITE:HMR_SCENE_SET_CHANGED");
      expect(page).not.toContain("restart the dev server");
      expect(page).not.toContain("relancez le serveur de dev");
    },
  );
});

/** The 1-based line of the first source line that contains `needle`. */
function lineOf(file: string, needle: string): number {
  return (
    pageText(file)
      .split("\n")
      .findIndex((line) => line.includes(needle)) + 1
  );
}

describe("line citations of the reload pages", () => {
  it.each(BOTH("api/errors.md"))(
    "%s cites the real line of createVariantGuard in index.ts",
    (file) => {
      const section = sectionOf(pageText(file), "vite-variant-required");
      expect(section).toContain(
        `packages/vite/src/index.ts:${lineOf("packages/vite/src/index.ts", "createVariantGuard({")}\``,
      );
    },
  );
});

/** Per section of the error pages: its `index.ts` cites in page order, with the text of each line. */
const ERROR_CITES = [
  [
    "vite-hmr-scene-set-changed",
    [
      [362, "_sceneState = sceneStateOf(scenes, _resolved?.mainScene, true);"],
      [461, "queueReload(devServer, {"],
      [157, 'if (parts.length === 0) parts.push("a scene changed its export");'],
      [150, "if (added.length === 0 && removed.length === 0 && before?.main !== after.main) {"],
    ],
  ],
  ["vite-hmr-module-changed", [[482, "watchRestart(devServer, {"]]],
  ["vite-hmr-config-changed", [[476, "watchRestart(devServer, {"]]],
] as const;

describe("line citations of the dev server codes", () => {
  it("both error pages cite the scene set and restart lines", () => {
    const source = pageText("packages/vite/src/index.ts").split("\n");
    for (const file of BOTH("api/errors.md")) {
      const page = pageText(file);
      for (const [anchor, cites] of ERROR_CITES) {
        const found = sectionOf(page, anchor).matchAll(/packages\/vite\/src\/index\.ts:(\d+)/g);
        expect(
          [...found].map((match) => Number(match[1])),
          `${file} ${anchor}`,
        ).toEqual(cites.map(([line]) => line));
        for (const [line, text] of cites) expect(source[line - 1]?.trim(), `${line}`).toBe(text);
      }
    }
  });

  it("both build pipeline pages cite the variant guard lines", () => {
    const source = pageText("packages/vite/src/index.ts").split("\n");
    for (const file of BOTH("advanced/build-pipeline.md")) {
      expect(pageText(file), file).toContain("`packages/vite/src/index.ts:236-242`");
    }
    expect(source.slice(235, 242).map((line) => line.trim())).toEqual([
      "pipeline.api.register(",
      "createVariantGuard({",
      "root,",
      "variant: gwenConfig.engine.variant,",
      "...installedBy(gwenConfig, app, APP_PACKAGE_JSON, () => _underVitest),",
      "}),",
      ");",
    ]);
  });
});

const SWAP_ANCHORS = ["vite-hmr-extension-api-mismatch", "vite-hmr-plugin-swap-failed"] as const;

const SWAP_CODES = [
  "HMR_EXTENSION_API_MISMATCH",
  "HMR_PLUGIN_SWAP_FAILED",
  "HMR_PLUGIN_IN_USE",
] as const;

describe("the plugin swap reload codes", () => {
  it.each(BOTH("api/errors.md"))(
    "%s names the core file that rejects and the vite mapping",
    (file) => {
      const page = pageText(file);
      for (const anchor of SWAP_ANCHORS) {
        const section = sectionOf(page, anchor);
        expect(section).toContain("packages/core/src/hmr/hot-replace-plugin.ts");
        expect(section).toContain("packages/vite/src/hmr/runtime.ts");
      }
    },
  );
});

describe("line citations of the plugin swap codes", () => {
  it.each(BOTH("api/errors.md"))("%s cites the real mapping line of each swap code", (file) => {
    const page = pageText(file);
    for (const key of SWAP_CODES) {
      const line = lineOf("packages/vite/src/hmr/runtime.ts", `return ViteErrorCodes.${key};`);
      expect(line, key).toBeGreaterThan(0);
      const section = sectionOf(page, `vite-${key.toLowerCase().replaceAll("_", "-")}`);
      expect(section).toContain(`packages/vite/src/hmr/runtime.ts:${line}\``);
    }
  });
});

describe("the plugin swap with extensions on the plugin guide", () => {
  it.each(BOTH("kit/custom-plugin.md"))(
    "%s names the cascade and both new reload codes",
    (file) => {
      const page = pageText(file);
      expect(page).toContain("VITE:HMR_EXTENSION_API_MISMATCH");
      expect(page).toContain("VITE:HMR_PLUGIN_SWAP_FAILED");
      expect(page).toContain("`requires.plugins`");
    },
  );

  it.each(BOTH("kit/custom-plugin.md"))(
    "%s says an extension hot state survives a base swap",
    (file) => {
      const page = pageText(file);
      const anchor = file.includes("/fr/") ? "conserve son état `hot`" : "keeps its `hot` state";
      const start = page.indexOf(anchor);
      expect(start, file).toBeGreaterThan(0);
      const end = page.indexOf("\n\n", start);
      const paragraph = page.slice(start, end === -1 ? undefined : end);
      const saveAt = paragraph.indexOf("`hot.save`");
      const restoreAt = paragraph.indexOf("`hot.restore`");
      expect(saveAt, file).toBeGreaterThan(0);
      expect(restoreAt, file).toBeGreaterThan(saveAt);
    },
  );
});

/** The `en` and `fr` texts of `HMR_CONFIG_CHANGED` in the error table of `@gwenjs/vite`. */
function configRow(): readonly [string, string] {
  const lines = pageText("packages/vite/errors.table.json").split("\n");
  const row = lines.findIndex((line) => line.includes('"name": "HMR_CONFIG_CHANGED"'));
  return [lines[row + 1] ?? "", lines[row + 2] ?? ""];
}

describe("the config of a game on the reload pages", () => {
  it("stale import limit told", () => {
    // What a restart reads, what stays old after it, then what a read again changes in an address.
    const en = [
      "A restart of the dev server reads a saved `.js`, `.mjs` or `.cjs` config and its local files again. A save of such a config starts no restart yet.",
      "Only a new `gwen dev` reads again what Node holds of a linked package, an ES module that a CommonJS file imports or requires, and a local `.mjs` file, or `.js` file under `type: module`, that a `.ts` config imports.",
      "After a restart, `import.meta.url` ends with a query in a `.js` or `.mjs` config and in the local ES modules it imports.",
    ];
    const fr = [
      "Un redémarrage du serveur de dev relit une config `.js`, `.mjs` ou `.cjs` sauvegardée et ses fichiers locaux. La sauvegarde d'une telle config ne lance pas encore de redémarrage.",
      "Seul un nouveau `gwen dev` relit ce que Node tient d'un paquet lié, un module ES qu'un fichier CommonJS importe ou requiert, et un fichier local `.mjs`, ou `.js` sous `type: module`, qu'importe une config `.ts`.",
      "Après un redémarrage, `import.meta.url` finit par une requête dans une config `.js` ou `.mjs` et dans les modules ES locaux qu'elle importe.",
    ];
    const [enRow, frRow] = configRow();
    const anchor = "vite-hmr-config-changed";
    for (const sentence of en) {
      expect(sectionOf(pageText("docs/api/errors.md"), anchor)).toContain(sentence);
      expect(enRow).toContain(sentence);
    }
    for (const sentence of fr) {
      expect(sectionOf(pageText("docs/fr/api/errors.md"), anchor)).toContain(sentence);
      expect(frRow).toContain(sentence);
    }
  });
});
