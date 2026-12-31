/** The disk of the first scan (#2309): vite takes `fs.stat` and `fs.lstat` as it loads, so they are
 * replaced before and put back after. Import with `await import`, before anything imports vite. */
import fs from "node:fs";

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
