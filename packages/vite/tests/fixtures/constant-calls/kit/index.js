import { checkBlock, checkLevel } from "./rules.js";

/** A running game: the same check, and `raise` throws the error. */
const game = {
  raise(_path, error) {
    throw error;
  },
};

export function block(data) {
  checkBlock(data, game);
  return data;
}

export function defineLevel(data) {
  checkLevel(data, game);
  return data;
}

export function place(_id, data) {
  return block(data);
}

/** No rule names it. */
export function other(data) {
  return data;
}
