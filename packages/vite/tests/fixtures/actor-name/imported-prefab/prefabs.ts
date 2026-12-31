import { definePrefab } from "@gwenjs/core/actor";

export default definePrefab([]);
export const Direct = definePrefab([]);
const held = definePrefab([]) satisfies object;
export { held as Listed, held as "Quoted" };
export let Loose = definePrefab([]);
Loose = Direct;
export const NAME = "imported";
export const Other = { components: [] };
export const Hidden = definePrefab([]);
export const Owned = definePrefab([]);
