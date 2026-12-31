import { GwenError } from "@gwenjs/schema";

export class BlockKitError extends GwenError {
  static docsBase = "https://example.test/block-kit";
  constructor(what) {
    super("BLOCKS:BAD_BLOCK", what, { hint: "Give each block a width and a height above 0." });
  }
}
