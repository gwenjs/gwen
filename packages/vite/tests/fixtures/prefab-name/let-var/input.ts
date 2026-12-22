import { definePrefab } from "@gwenjs/core/actor";

let Hidden = definePrefab([]);
let Other = definePrefab([]);
Hidden = definePrefab([]);
Other = definePrefab([]);
export const seen = Hidden ?? Other;

export const kept = (/*@map*/ keptMark) => keptMark;
