import { chmod, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { withPrivateTmpdir } from "./helpers/fixture.js";

/** A directory mode 0555 stays writable for root, and Windows has no such mode. */
const CAN_LOCK_DIRECTORY = process.platform !== "win32" && process.getuid?.() !== 0;

const initial = process.env.TMPDIR;
const parents: string[] = [];

afterEach(async () => {
  if (initial === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = initial;
  for (const parent of parents.splice(0)) {
    await chmod(parent, 0o700);
    await rm(parent, { recursive: true, force: true });
  }
});

describe("withPrivateTmpdir", () => {
  it.skipIf(!CAN_LOCK_DIRECTORY)(
    "shows the error of the body, or else the one of the removal",
    async () => {
      const parent = await mkdtemp(path.join(tmpdir(), "gwen-conformance-private-"));
      parents.push(parent);
      process.env.TMPDIR = parent;
      // Its parent read-only, the private directory cannot be removed.
      const lockParent = () => chmod(parent, 0o555);
      const failure = new Error("the body failed");

      const both = await withPrivateTmpdir(async () => {
        await lockParent();
        throw failure;
      }).catch((error: unknown) => error);
      await chmod(parent, 0o700);
      const removalOnly = await withPrivateTmpdir(lockParent).catch((error: unknown) => error);

      expect(both).toBe(failure);
      expect(removalOnly).toMatchObject({ code: "EACCES" });
    },
  );
});
