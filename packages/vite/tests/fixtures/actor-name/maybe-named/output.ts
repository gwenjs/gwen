import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { ImportedPrefab, NAME } from "./other";

export const prefab = definePrefab([], { name: "prefab" });
const LOCAL = "local";
let loose = definePrefab([], { name: "loose" });
loose = prefab;

export const Local = defineActor(LOCAL, prefab, () => 0) satisfies object;
export const Named = defineActor(NAME, prefab, () => 0) satisfies object;
export const Short = defineActor(NAME, () => 0) satisfies object;
export const Imported = defineActor("Imported", ImportedPrefab, () => 0) satisfies object;
export const Loose = defineActor(loose, () => 0) satisfies object;
export const Text = defineActor("text", prefab, () => 0) satisfies object;
export const Templated = defineActor(`t`, prefab, () => 0) satisfies object;
export const Spread = defineActor(...ImportedPrefab) satisfies object;

export const BareImported = defineActor("BareImported", ImportedPrefab, () => 0);
export const BareNamed = defineActor("BareNamed", NAME, prefab, () => 0);

export const Anchor = defineActor("Anchor", prefab, (/*@map*/ spot) => spot) satisfies object;
