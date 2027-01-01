// gwen:features — what a `method` rule makes the scan parse.
import { describe, expect, it } from "vitest";
import type { DeclaredRule } from "../../src/features/names.js";
import { featureUsesIn } from "../../src/features/scan.js";
import { parseModule } from "../../src/pipeline/parse.js";

const ruleOf = (rule: DeclaredRule["rule"]): DeclaredRule => ({
  feature: "cameraRealClock",
  module: "@demo/viewer",
  packages: [],
  rule,
});
const METHOD = ruleOf({ method: "shake", option: "clock" });
const OTHER = ruleOf({ call: "useViewer", from: "@demo/viewer", option: "clock" });

/** How many times the scan of `code` parses it. */
function parses(code: string, rule: DeclaredRule): number {
  let count = 0;
  featureUsesIn(code, "src/x.js", [rule], undefined, new Set(), () => {
    count += 1;
    return parseModule("src/x.js", code).program;
  });
  return count;
}

describe("gwen:features — a method rule and the parse", () => {
  it("parsed for a method rule", () => {
    const unread = [
      "handlers[type](1, e);",
      "handlers[type]?.(1, e);",
      "(handlers[type])(1, e);",
      "handlers[type] /* c */ (1, e);",
      "handlers[type] // c\n(1, e);",
      // Any white space of the language, not the ASCII one alone
      "handlers[type]\u00a0(1, e);",
    ];
    for (const code of unread) {
      expect([code, parses(code, METHOD)]).toEqual([code, 1]);
      expect([code, parses(code, OTHER)]).toEqual([code, 0]);
    }
    expect(parses("export const first = list[0];", METHOD)).toBe(0);
    // A `]` before a `/` that opens no comment: the end of a class of a regex, a division
    expect(parses("export const dashed = (s) => s.replace(/[:_]/g, s[0] / 2);", METHOD)).toBe(0);
  });
});
