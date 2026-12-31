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

export function checkBlock(block, report) {
  // Thrown without `raise`: an error of the kit, then a plain one.
  if (block?.fail === "gwen") throw new BlockKitError("The block refuses itself.");
  if (block?.fail === "plain") throw new Error("boom");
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
