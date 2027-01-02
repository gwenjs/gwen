/**
 * Packed collision rows. Stride 16, 20 and 28 are narrower layouts. Stride 44 is the live 2D one.
 */

import { describe, expect, it } from "vitest";
import * as api from "../src/index.js";
import type { CollisionEventLayout, InternalCollisionEvent } from "../src/index.js";

function blank(): InternalCollisionEvent {
  return { slotA: -1, slotB: -1, aColliderId: 111, bColliderId: 222, started: true };
}

function buffer(bytes: number): DataView {
  return new DataView(new ArrayBuffer(bytes));
}

function write16(
  view: DataView,
  index: number,
  slotA: number,
  slotB: number,
  flags: number,
  colA: number,
  colB: number,
): void {
  const base = index * 16;
  view.setUint32(base, slotA, true);
  view.setUint32(base + 4, slotB, true);
  view.setUint32(base + 8, flags, true);
  view.setUint16(base + 12, colA, true);
  view.setUint16(base + 14, colB, true);
}

function write20(
  view: DataView,
  index: number,
  slotA: number,
  slotB: number,
  colA: number,
  colB: number,
  flags: number,
): void {
  const base = index * 20;
  view.setUint32(base, slotA, true);
  view.setUint32(base + 4, slotB, true);
  view.setUint32(base + 8, colA, true);
  view.setUint32(base + 12, colB, true);
  view.setUint8(base + 16, flags);
}

const LAYOUT_16: CollisionEventLayout = { stride: 16, idWidth: 2 };
const LAYOUT_20: CollisionEventLayout = { stride: 20, idWidth: 4 };

describe("readCollisionEvents", () => {
  it("reads the 16-byte layout", () => {
    expect(typeof api.readCollisionEvents).toBe("function");
    const view = buffer(32);
    write16(view, 0, 11, 22, 1, 7, 8);
    write16(view, 1, 33, 44, 0, 9, 10);
    const pool = [blank(), blank()];
    const count = api.readCollisionEvents(view, 2, pool, LAYOUT_16);
    expect(count).toBe(2);
    expect(pool[0]).toEqual({
      slotA: 11,
      slotB: 22,
      aColliderId: 7,
      bColliderId: 8,
      started: true,
    });
    expect(pool[1]).toEqual({
      slotA: 33,
      slotB: 44,
      aColliderId: 9,
      bColliderId: 10,
      started: false,
    });
  });

  it("reads the 20-byte layout", () => {
    expect(typeof api.readCollisionEvents).toBe("function");
    const view = buffer(40);
    write20(view, 0, 11, 22, 7, 8, 1);
    write20(view, 1, 33, 44, 9, 10, 0);
    const pool = [blank(), blank()];
    const count = api.readCollisionEvents(view, 2, pool, LAYOUT_20);
    expect(count).toBe(2);
    expect(pool[0]).toEqual({
      slotA: 11,
      slotB: 22,
      aColliderId: 7,
      bColliderId: 8,
      started: true,
    });
    expect(pool[1]).toEqual({
      slotA: 33,
      slotB: 44,
      aColliderId: 9,
      bColliderId: 10,
      started: false,
    });
  });

  it("reads the 20-byte 3D row with flags at 8", () => {
    const view = buffer(60);
    const rows = [
      [11, 22, 1, 65_543, 0xfffffffe],
      [33, 44, 2, 0xffffffff, 65_536],
      [55, 66, 5, 65_535, 0xffffffff],
    ];
    rows.forEach((row, index) => {
      row.forEach((word, at) => view.setUint32(index * 20 + at * 4, word, true));
    });
    const pool = [blank(), blank(), blank()];
    const layout: CollisionEventLayout = { stride: 20, idWidth: 4, flagsAt: 8 };
    expect(api.readCollisionEvents(view, 3, pool, layout)).toBe(3);
    expect(pool).toEqual([
      { slotA: 11, slotB: 22, aColliderId: 65_543, bColliderId: 4_294_967_294, started: true },
      { slotA: 33, slotB: 44, bColliderId: 65_536, started: false, aRemoved: true },
      { slotA: 55, slotB: 66, aColliderId: 65_535, started: true, bRemoved: true },
    ]);
  });

  it("reads the 28-byte layout with its normal", () => {
    const view = buffer(56);
    const write28 = (index: number, flags: number, x: number, y: number): void => {
      const base = index * 28;
      [11, 22, 7, 8].forEach((word, at) => view.setUint32(base + at * 4, word, true));
      view.setUint8(base + 16, flags);
      view.setFloat32(base + 20, x, true);
      view.setFloat32(base + 24, y, true);
    };
    write28(0, 1, 0.5, -0.25);
    write28(1, 0, -0.75, 0.125);
    const pool = [blank(), blank()];
    const layout: CollisionEventLayout = { stride: 28, idWidth: 4 };
    expect(api.readCollisionEvents(view, 2, pool, layout)).toBe(2);
    const row = { slotA: 11, slotB: 22, aColliderId: 7, bColliderId: 8 };
    expect(pool).toEqual([
      { ...row, started: true, normal: { x: 0.5, y: -0.25, z: 0 } },
      { ...row, started: false, normal: { x: -0.75, y: 0.125, z: 0 } },
    ]);
    const first = pool[0]?.normal;
    write28(0, 1, 1, 0);
    api.readCollisionEvents(view, 1, pool, layout);
    expect(pool[0]?.normal).toBe(first);
    expect(first).toEqual({ x: 1, y: 0, z: 0 });
    // The same pool entry read with a layout that has no normal carries none.
    write20(view, 0, 11, 22, 7, 8, 1);
    api.readCollisionEvents(view, 1, pool, LAYOUT_20);
    expect(pool[0]?.normal).toBeUndefined();
    expect(pool[0]).toEqual({ ...row, started: true });
  });

  it("reads the 32-byte 3D row with its normal", () => {
    const view = buffer(64);
    const write32 = (index: number, flags: number, x: number, y: number, z: number): void => {
      const base = index * 32;
      [11, 22, flags, 65_543, 65_536].forEach((word, at) =>
        view.setUint32(base + at * 4, word, true),
      );
      [x, y, z].forEach((value, at) => view.setFloat32(base + 20 + at * 4, value, true));
    };
    write32(0, 1, 0.5, -0.25, 0.75);
    write32(1, 0, -0.75, 0.125, -0.5);
    const pool = [blank(), blank()];
    const layout: CollisionEventLayout = { stride: 32, idWidth: 4, flagsAt: 8 };
    expect(api.readCollisionEvents(view, 2, pool, layout)).toBe(2);
    const row = { slotA: 11, slotB: 22, aColliderId: 65_543, bColliderId: 65_536 };
    expect(pool).toEqual([
      { ...row, started: true, normal: { x: 0.5, y: -0.25, z: 0.75 } },
      { ...row, started: false, normal: { x: -0.75, y: 0.125, z: -0.5 } },
    ]);
    const first = pool[0]?.normal;
    write32(0, 1, 0, 0, 1);
    api.readCollisionEvents(view, 1, pool, layout);
    expect(pool[0]?.normal).toBe(first);
    expect(first).toEqual({ x: 0, y: 0, z: 1 });
    // The same pool entry read as a 2D row: the same object, with no `z` left over.
    api.readCollisionEvents(view, 1, pool, { stride: 28, idWidth: 4 });
    expect(pool[0]?.normal).toBe(first);
    expect(first?.z).toBe(0);
    // A layout with no normal carries none.
    api.readCollisionEvents(view, 1, pool, LAYOUT_20);
    expect(pool[0]?.normal).toBeUndefined();
  });

  it("reads the removed side bits", () => {
    const view = buffer(60);
    write20(view, 0, 11, 22, 7, 8, 2);
    write20(view, 1, 33, 44, 9, 10, 4);
    write20(view, 2, 55, 66, 9, 10, 7);
    const pool = [blank(), blank(), blank()];
    api.readCollisionEvents(view, 3, pool, LAYOUT_20);
    const bits = pool.map((e) => [e.started, e.aRemoved, e.bRemoved]);
    expect(bits).toEqual([
      [false, true, undefined],
      [false, undefined, true],
      [true, true, true],
    ]);
    // The same pool entry reused for a row with no bit carries none.
    write20(view, 0, 11, 22, 7, 8, 1);
    api.readCollisionEvents(view, 1, pool, LAYOUT_20);
    const plain = { slotA: 11, slotB: 22, aColliderId: 7, bColliderId: 8, started: true };
    expect(pool[0]).toEqual(plain);
  });

  it("the 16-byte layout reads its removed bits", () => {
    const view = buffer(48);
    write16(view, 0, 11, 22, 2, 7, 8);
    write16(view, 1, 33, 44, 4, 9, 10);
    write16(view, 2, 55, 66, 7, 9, 10);
    const pool = [blank(), blank(), blank()];
    api.readCollisionEvents(view, 3, pool, LAYOUT_16);
    const bits = pool.map((e) => [e.started, e.aRemoved, e.bRemoved]);
    expect(bits).toEqual([
      [false, true, undefined],
      [false, undefined, true],
      [true, true, true],
    ]);
    // The same pool entry reused for a row with no bit carries none.
    write16(view, 0, 11, 22, 1, 7, 8);
    api.readCollisionEvents(view, 1, pool, LAYOUT_16);
    const plain = { slotA: 11, slotB: 22, aColliderId: 7, bColliderId: 8, started: true };
    expect(pool[0]).toEqual(plain);
  });

  it("0xffff means absent", () => {
    expect(typeof api.readCollisionEvents).toBe("function");
    const narrow = buffer(16);
    write16(narrow, 0, 1, 2, 1, 0xffff, 0xfffe);
    const narrowPool = [blank()];
    expect(api.readCollisionEvents(narrow, 1, narrowPool, LAYOUT_16)).toBe(1);
    expect(narrowPool[0]).toEqual({
      slotA: 1,
      slotB: 2,
      bColliderId: 65534,
      started: true,
    });

    const wide = buffer(20);
    write20(wide, 0, 1, 2, 0xffffffff, 0xfffffffe, 1);
    const widePool = [blank()];
    expect(api.readCollisionEvents(wide, 1, widePool, LAYOUT_20)).toBe(1);
    expect(widePool[0]).toEqual({
      slotA: 1,
      slotB: 2,
      bColliderId: 4294967294,
      started: true,
    });
  });

  it("count 0 and the pool cap", () => {
    expect(typeof api.readCollisionEvents).toBe("function");
    const view = buffer(16);
    write16(view, 0, 11, 22, 1, 7, 8);
    const idle = [blank()];
    const idleEvent = idle[0];
    if (idleEvent === undefined) throw new Error("missing pool slot");
    idleEvent.slotA = 9;
    expect(api.readCollisionEvents(view, 0, idle, LAYOUT_16)).toBe(0);
    expect(idleEvent.slotA).toBe(9);
    expect(idle.length).toBe(1);

    const capped = [blank()];
    expect(api.readCollisionEvents(view, 4, capped, LAYOUT_16)).toBe(1);
    expect(capped.length).toBe(1);
    expect(capped[0]?.slotA).toBe(11);
  });

  it("reads bit 3 as sensor in every layout", () => {
    // Each layout, with the offset of its `flags`.
    const layouts: readonly (readonly [CollisionEventLayout, number])[] = [
      [LAYOUT_16, 8],
      [LAYOUT_20, 16],
      [{ stride: 20, idWidth: 4, flagsAt: 8 }, 8],
      [{ stride: 28, idWidth: 4 }, 16],
      [{ stride: 32, idWidth: 4, flagsAt: 8 }, 8],
    ];
    const seen = layouts.map(([layout, flagsAt]) => {
      const view = buffer(layout.stride);
      const pool = [blank()];
      // One pool entry, read again: a start and an end with bit 3, each then without it.
      return [9, 1, 8, 0].map((flags) => {
        view.setUint8(flagsAt, flags);
        api.readCollisionEvents(view, 1, pool, layout);
        const event = pool[0] ?? {};
        return "sensor" in event && event.sensor !== undefined ? [event.sensor] : [];
      });
    });
    expect(seen).toEqual(layouts.map(() => [[true], [], [true], []]));
  });

  it("an absent field is undefined", () => {
    // Each layout, with its offsets: flags, then the two collider ids.
    const layouts: readonly (readonly [CollisionEventLayout, number, number])[] = [
      [LAYOUT_16, 8, 12],
      [LAYOUT_20, 16, 8],
      [{ stride: 20, idWidth: 4, flagsAt: 8 }, 8, 12],
      [{ stride: 28, idWidth: 4 }, 16, 8],
      [{ stride: 32, idWidth: 4, flagsAt: 8 }, 8, 12],
    ];
    const fields = ["aColliderId", "bColliderId", "aRemoved", "bRemoved", "sensor"] as const;
    const seen = layouts.map(([layout, flagsAt, idsAt]) => {
      // One pool entry, full after a row with a normal, both ids and every flag bit.
      const pool = [blank()];
      const full = buffer(28);
      full.setUint32(8, 7, true);
      full.setUint32(12, 8, true);
      full.setUint8(16, 15);
      api.readCollisionEvents(full, 1, pool, { stride: 28, idWidth: 4 });
      const view = buffer(layout.stride);
      view.setUint8(flagsAt, 1);
      // Both ids absent: `0xffff` twice for the narrow row, `0xffffffff` twice for a wide one.
      view.setUint32(idsAt, 0xffffffff, true);
      if (layout.idWidth === 4) view.setUint32(idsAt + 4, 0xffffffff, true);
      api.readCollisionEvents(view, 1, pool, layout);
      const event = pool[0] ?? blank();
      const absent =
        layout.stride === 28 || layout.stride === 32 ? fields : ([...fields, "normal"] as const);
      return absent.map((field) => [field, field in event, event[field]]);
    });
    expect(seen).toEqual(
      layouts.map(([layout]) => {
        const absent =
          layout.stride === 28 || layout.stride === 32 ? fields : ([...fields, "normal"] as const);
        return absent.map((field) => [field, true, undefined]);
      }),
    );
  });

  it("an ended contact of stride 44 has a hit of zeros", () => {
    const layout: CollisionEventLayout = { stride: 44, idWidth: 4 };
    const view = buffer(44);
    /** Flags at +16, side at +17, then the normal, the point and the velocity from +20. */
    const row = (flags: number, side: number, values: readonly number[]) => {
      view.setUint8(16, flags);
      view.setUint8(17, side);
      values.forEach((value, k) => view.setFloat32(20 + 4 * k, value, true));
    };
    const pool = [blank()];
    const read = (as: CollisionEventLayout = layout) => {
      api.readCollisionEvents(view, 1, pool, as);
      const event = pool[0];
      return { hit: event?.hit && { ...event.hit }, normal: event?.normal && { ...event.normal } };
    };
    const zero = { x: 0, y: 0, z: 0 };
    const flat = { normalZ: 0, pointZ: 0, velocityZ: 0 };
    const started = { side: 4, otherSide: 3, normalX: 1, normalY: 0, pointX: 2, pointY: 3 };
    const full = { ...started, ...flat, velocityX: 5, velocityY: -6 };
    row(1, 4, [1, 0, 2, 3, 5, -6]);
    expect(read()).toEqual({ hit: full, normal: { x: 1, y: 0, z: 0 } });
    const object = pool[0]?.hit;
    // A sensor pair keeps the public normal at zero: its own is in the hit.
    row(9, 4, [1, 0, 2, 3, 5, -6]);
    expect(read()).toEqual({ hit: full, normal: zero });
    for (const [side, other] of [
      [1, 2],
      [2, 1],
      [3, 4],
    ] as const) {
      row(1, side, [1, 0, 2, 3, 5, -6]);
      expect([read().hit?.side, read().hit?.otherSide]).toEqual([side, other]);
    }
    // The entry that held a started hit reads the zeros of the end, in the same object.
    row(0, 0, [0, 0, 0, 0, 0, 0]);
    const none = { side: 0, otherSide: 0, normalX: 0, normalY: 0, pointX: 0, pointY: 0 };
    expect(read()).toEqual({
      hit: { ...none, ...flat, velocityX: 0, velocityY: 0 },
      normal: zero,
    });
    expect(pool[0]?.hit).toBe(object);
    expect(read({ stride: 28, idWidth: 4 }).hit).toBeUndefined();
  });

  it("an ended contact of stride 60 has a hit of zeros", () => {
    const layout: CollisionEventLayout = { stride: 60, idWidth: 4, flagsAt: 8 };
    const view = buffer(60);
    /** Flags at +8, normal, point and velocity from +20, then the two sides at +56 and +57. */
    const row = (flags: number, sides: readonly [number, number], values: readonly number[]) => {
      view.setUint32(8, flags, true);
      values.forEach((value, k) => view.setFloat32(20 + 4 * k, value, true));
      view.setUint8(56, sides[0]);
      view.setUint8(57, sides[1]);
    };
    const pool = [blank()];
    const read = () => {
      api.readCollisionEvents(view, 1, pool, layout);
      const event = pool[0];
      return { hit: event?.hit && { ...event.hit }, normal: event?.normal && { ...event.normal } };
    };
    const zero = { x: 0, y: 0, z: 0 };
    const values = [0, 0.5, 1, 2, 3, 4, 5, -6, 7];
    const full = {
      side: 5,
      otherSide: 4,
      normalX: 0,
      normalY: 0.5,
      normalZ: 1,
      pointX: 2,
      pointY: 3,
      pointZ: 4,
      velocityX: 5,
      velocityY: -6,
      velocityZ: 7,
    };
    row(1, [5, 4], values);
    expect(read()).toEqual({ hit: full, normal: { x: 0, y: 0.5, z: 1 } });
    const object = pool[0]?.hit;
    // A sensor pair keeps the public normal at zero: its own is in the hit.
    row(9, [5, 4], values);
    expect(read()).toEqual({ hit: full, normal: zero });
    row(
      0,
      [0, 0],
      values.map(() => 0),
    );
    const none = Object.fromEntries(Object.keys(full).map((key) => [key, 0]));
    expect(read()).toEqual({ hit: none, normal: zero });
    expect(pool[0]?.hit).toBe(object);
    // A pool entry that held a 3D hit keeps no `z` when a 2D row is read into it.
    row(1, [5, 4], values);
    read();
    api.readCollisionEvents(buffer(44), 1, pool, { stride: 44, idWidth: 4 });
    const hit = pool[0]?.hit;
    expect([hit?.normalZ, hit?.pointZ, hit?.velocityZ]).toEqual([0, 0, 0]);
  });
});
