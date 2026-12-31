import { GwenError } from "@gwenjs/schema";
import { BlockKitError } from "./errors.js";

/** The faults of one block, each with its path from the argument. */
function faultsOf(block, at = []) {
  if (typeof block !== "object" || block === null) return [[at, "A block is not an object."]];
  return ["w", "h"]
    .filter((side) => !(block[side] > 0))
    .map((side) => [[...at, side], `A block has \`${side}: ${block[side]}\`.`]);
}

/** One error for all the faults, at the path of the first one. */
function stop(faults, report) {
  const [first] = faults;
  if (first === undefined) return;
  report.raise(first[0], new BlockKitError(faults.map(([, what]) => what).join(" ")));
}

/** What a `check` may return, by mistake for a promise: `returns` of the block names one. */
const RETURNS = {
  awaited: async (report) => {
    await Promise.resolve();
    report.raise([], new BlockKitError("Refused after an await."));
  },
  raised: async (report) => report.raise([], new BlockKitError("Refused by raise.")),
  thrown: async () => {
    throw new BlockKitError("Refused by throw.");
  },
  promise: () => Promise.resolve(1),
  object: () => ({ then: (resolve) => resolve(undefined) }),
  function: () => Object.assign(() => {}, { then: (resolve) => resolve(false) }),
  refusing: () => ({ then: (_resolve, reject) => reject(new Error("refused")) }),
  throwing: () => ({
    then() {
      throw new Error("then threw");
    },
  }),
  // No thenable: a synchronous `check` may return one of these.
  false: () => false,
  null: () => null,
  thenField: () => ({ then: 1 }),
};

export function checkBlock(block, report) {
  if (block?.returns !== undefined) return RETURNS[block.returns](report);
  // Thrown without `raise`: an error of the kit, then a plain one.
  if (block?.fail === "gwen") throw new BlockKitError("The block refuses itself.");
  if (block?.fail === "plain") throw new Error("boom");
  if (block?.fail === "undefined") throw undefined;
  if (block?.fail === "caused") {
    const cause = new Error("the root cause");
    throw new GwenError("BLOCKS:BAD_BLOCK", "The block has a cause.", { cause });
  }
  stop(faultsOf(block), report);
}

export function checkLevel(level, report) {
  const blocks = level?.blocks;
  if (!Array.isArray(blocks)) report.raise(["blocks"], new BlockKitError("A level has no blocks."));
  stop(
    blocks.flatMap((block, index) => faultsOf(block, ["blocks", index])),
    report,
  );
}
