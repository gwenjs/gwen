import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const EN = {
  accepted: "A target made there is accepted",
  waits: "its create waits for the close of a chunk loop",
  unchecked: "The transform of a target made there is not checked",
  history: "has a transform but",
};

const PAGES = [
  { file: "packages/camera-core/README.md", heading: "## Engine verbs", ...EN },
  { file: "docs/api/camera-core.md", heading: "### Calls in a query loop", ...EN },
  {
    file: "docs/fr/api/camera-core.md",
    heading: "### Appels dans une boucle de query",
    accepted: "Une cible créée là est acceptée",
    waits: "sa création attend la fermeture d'une boucle de chunks",
    unchecked: "Le transform d'une cible créée là n'est pas vérifié",
    history: "a un transform mais",
  },
];

function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

/** The text from the heading that starts with `heading` to the next `#`, `##` or `###` one. */
function sectionOf(page: string, heading: string): string {
  const lines = page.split("\n");
  const start = lines.findIndex((line) => line.startsWith(heading));
  const end = lines.findIndex((line, i) => i > start && /^#{1,3} /.test(line));
  return start < 0 ? "" : lines.slice(start, end < 0 ? undefined : end).join("\n");
}

/** The JSDoc block just above `declaration` in `file`, as one line of text. */
function jsdocOf(file: string, declaration: string): string {
  const head = read(file).split(declaration)[0] ?? "";
  const block = head.slice(head.lastIndexOf("/**"));
  return block.replace(/\n\s*\* ?/g, " ").replace(/\s+/g, " ");
}

describe("a follow target in an open chunk loop, in the camera-core pages", () => {
  it("the camera-core pages say the follow rule of a query loop", () => {
    for (const { file, heading, accepted, waits, unchecked, history } of PAGES) {
      const page = read(file);
      const pending = page
        .split("\n")
        .filter((line) => line.startsWith("| `CameraTargetStatus.Pending`"));
      expect(pending, file).toHaveLength(1);
      expect(pending[0], file).toContain(waits);
      expect(pending[0], file).not.toContain(history);

      const rule = sectionOf(page, heading);
      expect(rule, file).toContain(accepted);
      expect(rule, file).toContain(unchecked);
      expect(rule, file).toContain("`CAMERA:FOLLOW_TARGET_DEAD`");
      expect(rule, file).toContain("`camera:follow-lost`");
      expect(rule, file).toContain("`no-transform`");
      expect(page, file).not.toMatch(/Make the follow target before|make it before the loop/);
      expect(page, file).not.toContain("créez-la avant la boucle");
    }
  });

  it("the JSDoc of the follow verb and of the statuses says the loop rule", () => {
    const src = "packages/camera-core/src";
    const verb = jsdocOf(`${src}/engine-verbs.ts`, "export function setCameraFollow(");
    const statuses = jsdocOf(`${src}/target-reader.ts`, "export const CameraTargetStatus = {");

    expect(verb).toContain(EN.accepted);
    expect(verb).toContain(EN.unchecked);
    expect(verb).toContain("`no-transform`");
    expect(statuses).toContain(EN.waits);
    expect(statuses).not.toContain(EN.history);
  });
});
