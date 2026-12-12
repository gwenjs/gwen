/**
 * Prefix rule for the main entry of @gwenjs/physics-core.
 * `LAYER_ERROR_CODES` is data, so it is not an allow entry: a non-function name is stale.
 */

import { runComposableSurfaceSuite } from "@gwenjs/plugin-conformance";
import * as api from "@gwenjs/physics-core";

const ALLOW: Readonly<Record<string, string>> = {
  decodeDisabledBodyReason: "pure decoder; it takes a code and does not touch an engine",
  emitDisabledBodies: "engine is an argument; the emit prefix is not a composable prefix",
  dedupeContactsByPair: "pure list filter; it takes a contact array and does not touch an engine",
  selectContactsForEntityId:
    "pure list filter; it takes a contact array and does not touch an engine",
  selectResolvedContactsForEntityId:
    "pure list filter; it takes a contact array and does not touch an engine",
  readCollisionEvents: "pure buffer reader; it takes a DataView and does not touch an engine",
  clearEngineContacts: "engine is an argument; the clear prefix is not a composable prefix",
  resolveMaterial: "pure table lookup; it takes a table and does not touch an engine",
  guardOwner: "engine is an argument; it reads the owner record and throws the supplied class",
  isStaleEntity: "engine is an argument; it asks that engine whether the id is alive",
  ownerOf: "pure lookup; it takes an owner record and a slot, and does not touch an engine",
  ownsBody: "pure lookup; it takes an owner record and an id, and does not touch an engine",
};

runComposableSurfaceSuite(api, { allow: Object.keys(ALLOW) });
