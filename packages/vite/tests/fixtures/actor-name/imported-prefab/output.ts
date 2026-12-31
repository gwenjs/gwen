import { defineActor } from "@gwenjs/core/actor";
import * as NS from "./prefabs";
import Defaulted, { Direct, Listed, Loose, NAME, Other } from "./prefabs";
import { Again, First, Head, Hidden, Nothing, Renamed, Direct as Starred } from "./barrel";
import { Direct as Beside, Owned } from "./destructured";
import { Gone } from "./missing";

export const Hero = defineActor("Hero", Direct, (/*@map*/ spot) => spot) satisfies object;
export const Held = defineActor("Held", Listed, () => 0) as object;
export const Passed = defineActor("Passed", Renamed, () => 0) satisfies object;
export const Imported = defineActor("Imported", First, () => 0) satisfies object;
export const Chained = defineActor("Chained", Again, () => 0) satisfies object;
export const Fallback = defineActor("Fallback", Head, () => 0) satisfies object;
export const Star = defineActor("Star", Starred, () => 0) satisfies object;
export const Past = defineActor("Past", Beside, () => 0) satisfies object;

export const Space = defineActor(NS, () => 0) satisfies object;
export const Let = defineActor(Loose, () => 0) satisfies object;
export const Text = defineActor(NAME, () => 0) satisfies object;
export const Value = defineActor(Other, () => 0) satisfies object;
export const Destructured = defineActor(Owned, () => 0) satisfies object;
export const Missing = defineActor(Gone, () => 0) satisfies object;
export const Shadowed = defineActor(Hidden, () => 0) satisfies object;
export const Absent = defineActor(Nothing, () => 0) satisfies object;

export default defineActor("input-gw4u", Defaulted, () => 0);
