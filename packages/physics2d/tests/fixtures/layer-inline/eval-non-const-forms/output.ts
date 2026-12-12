import { defineLayers } from "@gwenjs/physics-core";
const A = defineLayers({ x: foo() });
const B = defineLayers({ x: `1` });
const C = defineLayers({ x: 1 / 2 });
const D = defineLayers({ x: 4294967296 });
const E = defineLayers({ x: 1e20 });
const F = defineLayers({ x: 0x1_0000_0001 });
export const refs = A.x + B.x + C.x + D.x + E.x + F.x;

export const value = 2 + /*@map*/ kept;
