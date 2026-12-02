import { describe, expect, it } from "vitest";
import { Types, computeSchemaLayout } from "../src/schema";
import { StringPoolManager } from "../src/utils/string-pool";

const NULL_LANE = 4_294_967_295;

describe("Types.entity serialization", () => {
  it("Types.entity writes index then generation as two little endian u32 and reads them back", () => {
    const layout = computeSchemaLayout({ target: Types.entity });
    const view = new DataView(new ArrayBuffer(layout.byteLength));
    const strings = new StringPoolManager();

    const written = layout.serialize(
      { target: { index: 16_777_217, generation: NULL_LANE } },
      view,
      strings,
    );

    expect(written).toBe(8);
    expect(view.getUint32(0, true)).toBe(16_777_217);
    expect(view.getUint32(4, true)).toBe(NULL_LANE);
    expect(layout.deserialize(view, strings)).toEqual({
      target: { index: 16_777_217, generation: NULL_LANE },
    });
  });

  it("Types.entity keeps the largest and the zero reference exact", () => {
    const layout = computeSchemaLayout({ target: Types.entity });
    const view = new DataView(new ArrayBuffer(layout.byteLength));
    const strings = new StringPoolManager();

    layout.serialize({ target: { index: 0, generation: 0 } }, view, strings);
    expect(layout.deserialize(view, strings)).toEqual({ target: { index: 0, generation: 0 } });

    layout.serialize({ target: { index: NULL_LANE, generation: NULL_LANE } }, view, strings);
    expect(layout.deserialize(view, strings)).toEqual({
      target: { index: NULL_LANE, generation: NULL_LANE },
    });
  });

  it("Types.entity is 8 bytes in a row and does not shift the next field", () => {
    const layout = computeSchemaLayout({ a: Types.u32, target: Types.entity, b: Types.f32 });
    const view = new DataView(new ArrayBuffer(layout.byteLength));
    const strings = new StringPoolManager();

    layout.serialize({ a: 7, target: { index: 16_777_217, generation: 3 }, b: 1.5 }, view, strings);

    expect(layout.byteLength).toBe(16);
    expect(view.getUint32(0, true)).toBe(7);
    expect(view.getUint32(4, true)).toBe(16_777_217);
    expect(view.getUint32(8, true)).toBe(3);
    expect(view.getFloat32(12, true)).toBe(1.5);
    expect(layout.deserialize(view, strings)).toEqual({
      a: 7,
      target: { index: 16_777_217, generation: 3 },
      b: 1.5,
    });
  });

  it("patch rewrites only the entity field and leaves the other fields", () => {
    const layout = computeSchemaLayout({ a: Types.u32, target: Types.entity, b: Types.f32 });
    const view = new DataView(new ArrayBuffer(layout.byteLength));
    const strings = new StringPoolManager();
    layout.serialize({ a: 7, target: { index: 1, generation: 2 }, b: 1.5 }, view, strings);

    layout.patch(view, { target: { index: 5, generation: 6 } }, strings);

    expect(view.getUint32(4, true)).toBe(5);
    expect(view.getUint32(8, true)).toBe(6);
    expect(layout.deserialize(view, strings)).toEqual({
      a: 7,
      target: { index: 5, generation: 6 },
      b: 1.5,
    });
  });

  it("an entity field left out of the data reads as the NULL reference", () => {
    const layout = computeSchemaLayout({ a: Types.u32, target: Types.entity });
    const view = new DataView(new ArrayBuffer(layout.byteLength));
    const strings = new StringPoolManager();

    expect(() => layout.serialize({ a: 9 }, view, strings)).not.toThrow();

    expect(view.getUint32(0, true)).toBe(9);
    expect(layout.deserialize(view, strings)).toEqual({
      a: 9,
      target: { index: NULL_LANE, generation: NULL_LANE },
    });
  });

  it("a half-built entity value keeps the absent lane NULL", () => {
    const layout = computeSchemaLayout({ target: Types.entity });
    const view = new DataView(new ArrayBuffer(layout.byteLength));
    const strings = new StringPoolManager();

    layout.serialize({ target: { index: 5 } }, view, strings);
    expect(layout.deserialize(view, strings)).toEqual({
      target: { index: 5, generation: NULL_LANE },
    });

    layout.serialize({ target: { generation: 6 } }, view, strings);
    expect(layout.deserialize(view, strings)).toEqual({
      target: { index: NULL_LANE, generation: 6 },
    });
  });
});
