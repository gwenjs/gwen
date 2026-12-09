import { afterEach, describe, expect, it } from "vitest";
import { GWEN_FRAMEWORK_HOOK_NAMESPACES } from "@gwenjs/schema";
import { checkPluginPackage } from "@gwenjs/plugin-conformance";
import type { ConformanceReport } from "@gwenjs/plugin-conformance";
import {
  createHooksFixture,
  setHookNamespace,
  SLOW_TEST_MS,
  writeSource,
} from "./helpers/fixture.js";

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  const pending = cleanups.splice(0);
  for (const cleanup of pending) {
    await cleanup();
  }
});

/** The owner each framework namespace names in a message. */
const OWNERS: Readonly<Record<string, string>> = {
  viewport: "@gwenjs/renderer-core",
  camera: "@gwenjs/camera-core",
  physics: "@gwenjs/physics-core",
  physics3d: "@gwenjs/physics3d",
};

function messagesWithCode(report: ConformanceReport, code: string): string[] {
  return report.findings.flatMap((finding) => {
    const actual: string = finding.code;
    return actual === code ? [finding.message] : [];
  });
}

describe("framework hook namespace owners", () => {
  it(
    "each framework namespace names its owner in both messages",
    async () => {
      expect(GWEN_FRAMEWORK_HOOK_NAMESPACES).toHaveLength(4);
      for (const namespace of GWEN_FRAMEWORK_HOOK_NAMESPACES) {
        const owner = OWNERS[namespace];
        expect(owner, `owner of ${namespace}`).toBeDefined();

        const emitting = await createHooksFixture("emits-framework");
        cleanups.push(emitting.cleanup);
        await writeSource(
          emitting.root,
          "src/index.ts",
          `import { emit } from "@gwenjs/core";\n\nexport function activate(): void {\n  emit("${namespace}:x");\n}\n`,
        );
        const emitted = await checkPluginPackage({ root: emitting.root, profile: "plugin" });
        const reserved = messagesWithCode(emitted, "CONFORMANCE:HOOK_RESERVED");
        expect(reserved).toHaveLength(1);
        expect(reserved[0]).toContain(`"${namespace}:x"`);
        expect(reserved[0]).toContain(`owned by ${owner}`);

        const claiming = await createHooksFixture("declared-and-emitted");
        cleanups.push(claiming.cleanup);
        await setHookNamespace(claiming.root, namespace);
        const claimed = await checkPluginPackage({ root: claiming.root, profile: "plugin" });
        const invalid = messagesWithCode(claimed, "CONFORMANCE:HOOK_NAMESPACE_INVALID");
        expect(invalid).toHaveLength(1);
        expect(invalid[0]).toContain(`owned by ${owner}`);
      }
    },
    SLOW_TEST_MS,
  );
});
