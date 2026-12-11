import { createEntityId, type EntityId } from "@gwenjs/schema";
import { describe, expect, it } from "vitest";
import * as api from "../src/index.js";
import type { CollisionContact } from "../src/index.js";

const a: EntityId = createEntityId(1, 1);
const b: EntityId = createEntityId(2, 1);
const c: EntityId = createEntityId(3, 1);
const d: EntityId = createEntityId(4, 1);

const contact = (
  entityA: EntityId,
  entityB: EntityId,
  started: boolean,
  aColliderId?: number,
  bColliderId?: number,
): CollisionContact => ({
  entityA,
  entityB,
  started,
  ...(aColliderId !== undefined ? { aColliderId } : {}),
  ...(bColliderId !== undefined ? { bColliderId } : {}),
});

describe("contact helpers", () => {
  it("the entry exports the three helpers as functions", () => {
    expect(typeof api.selectContactsForEntityId).toBe("function");
    expect(typeof api.selectResolvedContactsForEntityId).toBe("function");
    expect(typeof api.dedupeContactsByPair).toBe("function");
  });

  it("returns an empty list for an empty input and for an entity with no contact", () => {
    const list = [contact(a, b, true), contact(b, c, true)];
    expect(api.selectContactsForEntityId?.([], a)).toEqual([]);
    expect(api.selectResolvedContactsForEntityId?.([], a)).toEqual([]);
    expect(api.selectContactsForEntityId?.(list, d)).toEqual([]);
    expect(api.selectResolvedContactsForEntityId?.(list, d)).toEqual([]);
  });

  it("selects the contacts of an entity on side A or side B, in input order", () => {
    const ab = contact(a, b, true);
    const ca = contact(c, a, false);
    const bc = contact(b, c, true);
    const ad = contact(a, d, true);
    const list = [ab, bc, ca, ad];
    expect(api.selectContactsForEntityId?.(list, a)).toEqual([ab, ca, ad]);
    expect(api.selectResolvedContactsForEntityId?.(list, a)).toEqual([ab, ca, ad]);
    expect(api.selectContactsForEntityId?.(list, c)).toEqual([bc, ca]);
    expect(api.selectResolvedContactsForEntityId?.(list, c)).toEqual([bc, ca]);
  });

  it("dedupes a reversed pair and keeps the first occurrence", () => {
    const first = contact(a, b, true, 1, 2);
    const later = contact(b, a, true, 2, 1);
    const out = api.dedupeContactsByPair?.([first, later]);
    expect(out).toHaveLength(1);
    expect(out?.[0]).toBe(first);
  });

  it("keeps two collider pairs of one entity pair", () => {
    const one = contact(a, b, true, 1, 2);
    const two = contact(a, b, true, 3, 4);
    expect(api.dedupeContactsByPair?.([one, two])).toEqual([one, two]);
  });

  it("keeps two entity pairs that share collider ids or have none", () => {
    const sharedAb = contact(a, b, true, 1, 2);
    const sharedCd = contact(c, d, true, 1, 2);
    expect(api.dedupeContactsByPair?.([sharedAb, sharedCd])).toEqual([sharedAb, sharedCd]);
    const noIdsAb = contact(a, b, true);
    const noIdsCd = contact(c, d, true);
    expect(api.dedupeContactsByPair?.([noIdsAb, noIdsCd])).toEqual([noIdsAb, noIdsCd]);
  });

  it("keeps a different started state", () => {
    const start = contact(a, b, true, 1, 2);
    const stop = contact(a, b, false, 1, 2);
    expect(api.dedupeContactsByPair?.([start, stop])).toEqual([start, stop]);
  });
});
