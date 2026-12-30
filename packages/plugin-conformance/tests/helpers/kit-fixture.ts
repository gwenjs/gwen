/** A clean kit, made from the clean plugin fixture, and the findings of a report as lines. */
import { FRAMEWORK_RANGES } from "@gwenjs/schema";
import { checkPluginPackage } from "@gwenjs/plugin-conformance";
import type { CheckPluginPackageOptions, ConformanceReport } from "@gwenjs/plugin-conformance";
import { editManifest, fixtureOpener, writeInstalledPackage, writeSource } from "./fixture.js";

type Profile = CheckPluginPackageOptions["profile"];

export const ENTRIES = {
  ".": "./index.js",
  "./module": "./module.js",
  "./levels/*": "./levels/*.js",
  "./levels/secret/*": null,
  "./off": null,
};

const openFixture = fixtureOpener();

/** Add `name` to `peerDependencies`, or to `devDependencies`, on a range its profile accepts. */
export async function depend(
  root: string,
  name: string,
  section: "peerDependencies" | "devDependencies" = "peerDependencies",
): Promise<void> {
  const range = section === "peerDependencies" ? (FRAMEWORK_RANGES[name] ?? "^1.0.0") : "1.0.0";
  await editManifest(root, (manifest) => {
    manifest[section] = { ...manifest[section], [name]: range };
  });
}

/** Install `name` with `fields`, and list it in `section`. */
export async function install(
  root: string,
  name: string,
  fields: Record<string, unknown>,
  section?: "peerDependencies" | "devDependencies",
): Promise<void> {
  await writeInstalledPackage(root, name, fields);
  if (section !== undefined) await depend(root, name, section);
}

/**
 * A kit on two official plugins and a third-party one. Its build keeps a plugin import, as a
 * built kit does.
 */
export async function openKit(): Promise<string> {
  const { root } = await openFixture();
  const gwen = { type: "kit", moduleOptional: true };
  await editManifest(root, (manifest) => {
    manifest.gwen = gwen;
  });
  await install(root, "@gwenjs/physics2d", { exports: ENTRIES }, "peerDependencies");
  await install(root, "@gwenjs/input", { exports: ENTRIES }, "peerDependencies");
  const core = { "@gwenjs/core": "*" };
  await install(
    root,
    "lib-plugin",
    { exports: ENTRIES, peerDependencies: core },
    "peerDependencies",
  );
  await writeSource(
    root,
    "src/index.ts",
    [
      'export { a } from "@gwenjs/physics2d";',
      'export { b } from "@gwenjs/input";',
      'export { c } from "lib-plugin";',
      "export const ready = true;",
      "",
    ].join("\n"),
  );
  await writeSource(
    root,
    "dist/module.js",
    'export default function setup() {\n  return import("@gwenjs/input");\n}\n',
  );
  return root;
}

export async function check(root: string, profile: Profile = "kit"): Promise<ConformanceReport> {
  return checkPluginPackage({ root, profile });
}

/** `<code> <file> <message>` of every finding of `report`, sorted. */
export function told(report: ConformanceReport): string[] {
  return report.findings
    .map((finding) => {
      const code: string = finding.code;
      return `${code.replace("CONFORMANCE:", "")} ${finding.file} ${finding.message}`;
    })
    .sort();
}
