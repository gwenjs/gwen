import { defineLayers } from "@gwenjs/physics-core";
export const layers = defineLayers;
const L = defineLayers({ a: ~1, b: ~0 >> 1, c: (1 << 31) >> 31, d: ~0 >>> 4, e: 4294967295 });
export const value = L.a + L.b + L.c + L.d + L.e + /*@map*/ kept;
