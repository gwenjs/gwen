/** The tables of a game. The test runs this file again with another `?t=`, as a hot reload does. */
import { defineCollisions } from "../../../src/index";
import { edit } from "./collision-groups-edit";
import { Kit } from "./collision-groups-kit";

/** Edited, the table has a new first group, another order and other links. */
export const Game = edit.done
  ? defineCollisions({ added: [], crate: [Kit.ground], floor: [] })
  : defineCollisions({ floor: ["crate"], crate: [Kit.ground] });
/** Two kits bundled in one file, written with the same text. */
export const Left = defineCollisions({ ball: ["ball"] });
export const Right = defineCollisions({ ball: ["ball"] });
