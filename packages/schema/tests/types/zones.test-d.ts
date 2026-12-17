import { describe, expectTypeOf, it } from "vitest";
import type {
  GwenZoneArea,
  GwenZoneEvent,
  GwenZoneFocus,
  GwenZoneStatus,
  GwenZoneStreamer,
  HookBusBase,
} from "@gwenjs/schema";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

/** `true` when the property `K` of `T` can be assigned to. */
type IsWritable<T, K extends keyof T> = Equal<Pick<T, K>, { -readonly [P in K]: T[P] }>;

describe("zone contracts", () => {
  it("a schema-only listener types the zone:status event as GwenZoneEvent", () => {
    const hooks: HookBusBase = {
      hook() {
        return () => {};
      },
      removeHook() {},
    };
    hooks.hook("zone:status", (event) => {
      expectTypeOf(event).toEqualTypeOf<GwenZoneEvent>();
      expectTypeOf(event.zone).toEqualTypeOf<string>();
      expectTypeOf(event.scene).toEqualTypeOf<string | null>();
      expectTypeOf(event.previous).toEqualTypeOf<GwenZoneStatus>();
    });
  });

  it("GwenZoneStatus equals the five status literals", () => {
    expectTypeOf<GwenZoneStatus>().toEqualTypeOf<
      "unloaded" | "loading" | "spawning" | "active" | "failed"
    >();
  });

  it("the zone event payload is read-only and refuses an unknown status", () => {
    expectTypeOf<IsWritable<GwenZoneEvent, "status">>().toEqualTypeOf<false>();
    expectTypeOf<IsWritable<GwenZoneEvent, "previous">>().toEqualTypeOf<false>();
    expectTypeOf<IsWritable<GwenZoneEvent, "zone">>().toEqualTypeOf<false>();
    expectTypeOf<"gone">().not.toExtend<GwenZoneEvent["status"]>();
    expectTypeOf<"active">().toExtend<GwenZoneEvent["status"]>();
    expectTypeOf<GwenZoneArea>().toEqualTypeOf<{
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    }>();
    expectTypeOf<GwenZoneFocus>().toEqualTypeOf<{ readonly x: number; readonly y: number }>();
  });

  it("GwenZoneStreamer has the six members with their types", () => {
    expectTypeOf<GwenZoneStreamer["loaded"]>().toEqualTypeOf<readonly string[]>();
    expectTypeOf<GwenZoneStreamer["status"]>().toEqualTypeOf<(zone: string) => GwenZoneStatus>();
    expectTypeOf<GwenZoneStreamer["pin"]>().toEqualTypeOf<(zone: string) => Promise<void>>();
    expectTypeOf<GwenZoneStreamer["unpin"]>().toEqualTypeOf<(zone: string) => void>();
    expectTypeOf<GwenZoneStreamer["settled"]>().toEqualTypeOf<() => Promise<void>>();
    expectTypeOf<GwenZoneStreamer["stateOf"]>().toEqualTypeOf<(zone: string) => unknown>();
    expectTypeOf<keyof GwenZoneStreamer>().toEqualTypeOf<
      "loaded" | "status" | "pin" | "unpin" | "settled" | "stateOf"
    >();
  });
});
