// @generated
export * as ContactCodes from "./contact-codes.generated.js";

export const PhysicsErrorCodes = {
  /** `defineCollisions` got a table with more than 32 groups, or a listed name that is not a key of the table: the message gives the count, or the name and the known groups. Or the `groups` of a query got something that is not a group, from plain JS, an unset item of a list included: the message gives it. */
  INVALID_COLLISION_GROUPS: "PHYSICS:INVALID_COLLISION_GROUPS",
  /** Dev only. A collider, a query (`groups`) or `setGroup` got a group from another `defineCollisions` table than the first one used in this world. Two tables with the same names, order and links are one. The message names both groups. A production build does not check. */
  SECOND_COLLISION_TABLE: "PHYSICS:SECOND_COLLISION_TABLE",
} as const;

export const ENGINE_CODES = [] as const;
