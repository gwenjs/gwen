/** Real packages in temp folders for the `readPackageIssues` tests. No `fs` mock. */

import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const folders: string[] = [];

/** A new empty folder, by its real path. */
export function tempFolder(): string {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "gwen-packages-")));
  folders.push(folder);
  return folder;
}

export function removeFolders(): void {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
}

/** Writes `<dir>/<name>`. A string is written as it is, any other value as JSON. */
export function writeFileIn(dir: string, name: string, content: unknown): string {
  mkdirSync(dir, { recursive: true });
  const text = typeof content === "string" ? content : JSON.stringify(content);
  writeFileSync(path.join(dir, name), text);
  return dir;
}

export function manifest(dir: string, content: unknown): string {
  return writeFileIn(dir, "package.json", content);
}

export function modules(dir: string, name: string): string {
  return path.join(dir, "node_modules", name);
}

/** Installs a package in `<dir>/node_modules/<content.name>`. */
export function install(dir: string, content: { name: string; [key: string]: unknown }): string {
  return manifest(modules(dir, content.name), content);
}

/** Symlinks the folder `target` at `at`, as pnpm and `pnpm link` do. */
export function link(target: string, at: string): void {
  mkdirSync(path.dirname(at), { recursive: true });
  symlinkSync(target, at, "dir");
}

/**
 * A pnpm layout where only the kit reaches its peer, as `auto-install-peers` leaves it: both in
 * `.pnpm`, the peer beside the kit, and the kit alone linked at the game.
 */
export function installBesideKit(
  root: string,
  kit: { name: string },
  peer: { name: string },
): void {
  const store = path.join(root, "node_modules", ".pnpm");
  const kitStore = path.join(store, `${kit.name}@1.0.0`);
  const peerStore = path.join(store, `${peer.name}@1.0.0`);
  install(kitStore, kit);
  install(peerStore, peer);
  link(modules(peerStore, peer.name), modules(kitStore, peer.name));
  link(modules(kitStore, kit.name), modules(root, kit.name));
}

export function kit(name: string, peers: Record<string, string>, extra: object = {}) {
  return {
    name,
    version: "1.0.0",
    gwen: { type: "kit" },
    peerDependencies: peers,
    ...extra,
  };
}

export function plugin(name: string, version: string) {
  return { name, version, exports: { ".": "./index.js", "./module": "./module.js" } };
}

export function library(name: string, version: string) {
  return { name, version, exports: { ".": "./index.js" } };
}
