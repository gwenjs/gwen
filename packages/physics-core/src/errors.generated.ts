// @generated
export * as ContactCodes from "./contact-codes.generated.js";

export const PhysicsErrorCodes = {
  /** `defineCollisions` got a table with more than 32 groups, or a list that holds neither a key of the table nor a group, from plain JS: the message gives the count, or the value and the known groups. Or, in 2D, a collider, `setGroup` or a query met the 33rd group of a world: the message names the 32 others, and the refused call takes no place. Or the `groups` of a query got something that is not a group, from plain JS, an unset item of a list included: the message gives it. Or `linkGroups` got something that is not a group, from plain JS: the message gives it, and nothing is linked. */
  INVALID_COLLISION_GROUPS: "PHYSICS:INVALID_COLLISION_GROUPS",
  /** 3D only, dev only. A collider, a query (`groups`) or `setGroup` got a group from another `defineCollisions` table than the first one used in this world. Two tables with the same names, order and links are one. The message names both groups. A production build does not check. A 2D world takes the groups of any table. */
  SECOND_COLLISION_TABLE: "PHYSICS:SECOND_COLLISION_TABLE",
} as const;

export const ENGINE_CODES = [] as const;
