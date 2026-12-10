import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const srcDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src");

/** The doc comment that sits right above each `createLiveQuery` member declaration. */
function createLiveQueryDocs(): string[] {
  const docs: string[] = [];
  for (const name of readdirSync(srcDir).filter((file) => file.endsWith(".ts"))) {
    const lines = readFileSync(path.join(srcDir, name), "utf8").split("\n");
    lines.forEach((line, index) => {
      if (!/^\s+createLiveQuery</.test(line)) return;
      const doc: string[] = [];
      for (let at = index - 1; at >= 0 && /^\s*(\/\*\*|\*)/.test(lines[at] ?? ""); at -= 1) {
        doc.unshift(lines[at] ?? "");
      }
      docs.push(doc.join("\n"));
    });
  }
  return docs;
}

describe("plugin engine source", () => {
  it("createLiveQuery keeps its deprecation tag", () => {
    const docs = createLiveQueryDocs();
    expect(docs).toHaveLength(1);
    expect(docs[0]).toContain("@deprecated");
  });
});
