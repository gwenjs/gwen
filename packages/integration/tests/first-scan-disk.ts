/**
 * The disk of the first scan (#2246). Vite takes `fs.stat` and `fs.lstat` when it loads: they are
 * replaced before it and put back after, so only its watcher waits, on the paths a test holds.
 * Import it with `vi.hoisted`, before anything imports vite.
 */
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";

let held: (file: string) => boolean = () => false;
const waiting: Array<() => void> = [];

const slow: ProxyHandler<object> = {
  apply(real, self, args: unknown[]) {
    const run = (): void => {
      if (typeof real === "function") real.apply(self, args);
    };
    if (held(String(args[0]))) waiting.push(run);
    else run();
  },
};

const { stat, lstat } = fs;
Object.assign(fs, { stat: new Proxy(stat, slow), lstat: new Proxy(lstat, slow) });
await import("vite");
Object.assign(fs, { stat, lstat });

/** The watcher gets no `stat` of a path `when` takes, until `release`. */
export function hold(when: (file: string) => boolean): void {
  held = when;
}

export function release(): void {
  held = () => false;
  for (const run of waiting.splice(0)) run();
}

/** Tells each read of `folder` or of what is in it, sync or promise. Returns the restore. */
export function countReads(folder: string, onRead: (call: string, file: string) => void) {
  const counted = (call: string): ProxyHandler<object> => ({
    apply(real, self, args: unknown[]): unknown {
      const file = String(args[0]);
      if (file === folder || file.startsWith(folder + path.sep)) onRead(call, file);
      return typeof real === "function" ? real.apply(self, args) : undefined;
    },
  });
  const sync = {
    readdirSync: fs.readdirSync,
    statSync: fs.statSync,
    existsSync: fs.existsSync,
    readFileSync: fs.readFileSync,
  };
  const promises = {
    readdir: fs.promises.readdir,
    stat: fs.promises.stat,
    readFile: fs.promises.readFile,
  };
  Object.assign(fs, {
    readdirSync: new Proxy(sync.readdirSync, counted("readdirSync")),
    statSync: new Proxy(sync.statSync, counted("statSync")),
    existsSync: new Proxy(sync.existsSync, counted("existsSync")),
    readFileSync: new Proxy(sync.readFileSync, counted("readFileSync")),
  });
  Object.assign(fs.promises, {
    readdir: new Proxy(promises.readdir, counted("readdir")),
    stat: new Proxy(promises.stat, counted("stat")),
    readFile: new Proxy(promises.readFile, counted("readFile")),
  });
  syncBuiltinESMExports();
  return (): void => {
    Object.assign(fs, sync);
    Object.assign(fs.promises, promises);
    syncBuiltinESMExports();
  };
}
