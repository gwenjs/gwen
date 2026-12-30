import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { removeFolder } from "../src/pack-directory.js";

/** A directory mode 0555 stays writable for root, and Windows has no such mode. */
const CAN_LOCK_DIRECTORY = process.platform !== "win32" && process.getuid?.() !== 0;

/** One run shows the race of a removal too rarely. */
const RUNS = 100;
/** The read-only one is the first: the others are still being removed when it fails. */
const DIRECTORIES = ["d0", "d1", "d2", "d3", "d4", "d5", "d6"];

const parents: string[] = [];
const locked: string[] = [];

afterEach(async () => {
  // A removed directory has nothing to unlock.
  for (const directory of locked.splice(0)) await chmod(directory, 0o700).catch(() => undefined);
  for (const parent of parents.splice(0)) await rm(parent, { recursive: true, force: true });
});

async function openParent(): Promise<string> {
  const parent = await mkdtemp(path.join(tmpdir(), "gwen-conformance-remove-"));
  parents.push(parent);
  return parent;
}

async function lock(directory: string, mode: number): Promise<void> {
  locked.push(directory);
  await chmod(directory, mode);
}

/**
 * Remove `RUNS` copies of 7 directories, one of them read-only, and say what the removals
 * rejected with and what they left.
 */
async function removeLockedCopies(
  fill: (copy: string) => Promise<void> = async () => {},
): Promise<{ rejections: unknown[]; left: string[] }> {
  const parent = await openParent();
  const rejections: unknown[] = [];
  for (let run = 0; run < RUNS; run++) {
    const copy = path.join(parent, `copy-${run}`);
    for (const name of DIRECTORIES) {
      await mkdir(path.join(copy, name), { recursive: true });
      await writeFile(path.join(copy, name, "file.txt"), name);
    }
    await fill(copy);
    await lock(path.join(copy, "d0"), 0o555);
    await removeFolder(copy).catch((error: unknown) => rejections.push(error));
  }
  return { rejections, left: await readdir(parent) };
}

describe("removeFolder", () => {
  it.skipIf(!CAN_LOCK_DIRECTORY)(
    "removes a copy with a locked directory, a hundred times",
    async () => {
      const { rejections, left } = await removeLockedCopies();
      expect(rejections).toHaveLength(0);
      expect(left).toEqual([]);
    },
  );

  it.skipIf(!CAN_LOCK_DIRECTORY)(
    "gives no error for an absent folder, an empty one, then locked copies",
    async () => {
      const parent = await openParent();
      const empty = path.join(parent, "empty");
      await mkdir(empty);
      const rejections: unknown[] = [];
      for (const folder of [path.join(parent, "absent"), empty]) {
        await removeFolder(folder).catch((error: unknown) => rejections.push(error));
      }
      expect(rejections).toEqual([]);
      expect(await readdir(parent)).toEqual([]);
      const copies = await removeLockedCopies();
      expect(copies.rejections).toHaveLength(0);
      expect(copies.left).toEqual([]);
    },
  );

  it.skipIf(!CAN_LOCK_DIRECTORY)(
    "removes links from a locked copy and leaves their targets",
    async () => {
      const outside = await openParent();
      const directory = path.join(outside, "directory");
      const file = path.join(outside, "file.txt");
      await mkdir(directory);
      await writeFile(path.join(directory, "kept.txt"), "kept");
      await writeFile(file, "content");
      await lock(directory, 0o555);
      await chmod(file, 0o444);

      const { rejections, left } = await removeLockedCopies(async (copy) => {
        await symlink(directory, path.join(copy, "d1", "to-directory"));
        await symlink(file, path.join(copy, "d1", "to-file"));
      });

      expect((await stat(directory)).mode & 0o777).toBe(0o555);
      expect((await stat(file)).mode & 0o777).toBe(0o444);
      expect(await readFile(path.join(directory, "kept.txt"), "utf8")).toBe("kept");
      expect(await readFile(file, "utf8")).toBe("content");
      expect(rejections).toHaveLength(0);
      expect(left).toEqual([]);
    },
  );
});
