// @generated
export * as ContactCodes from "./contact-codes.generated.js";

export const PhysicsErrorCodes = {
  /** `defineCollisions` got a table with more than 32 groups, or a list that holds neither a key of the table nor a group, from plain JS: the message gives the count, or the value and the known groups. Or a collider, `setGroup` or a query met the 33rd group of a world: the message names the 32 others, and the refused call takes no place. Or the `groups` of a query got something that is not a group, from plain JS, an unset item of a list included: the message gives it. Or `linkGroups` got something that is not a group, from plain JS: the message gives it, and nothing is linked. */
  INVALID_COLLISION_GROUPS: "PHYSICS:INVALID_COLLISION_GROUPS",
  /** A body or a collider composable was called in the `enter` or the `exit` of a state of `useStates()`. An actor makes its body and its colliders in its factory, so the call makes nothing. A joint is not refused. */
  MADE_IN_STATE: "PHYSICS:MADE_IN_STATE",
} as const;

export const ENGINE_CODES = [] as const;
