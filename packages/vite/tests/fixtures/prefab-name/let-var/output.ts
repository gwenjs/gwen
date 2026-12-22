import { definePrefab } from "@gwenjs/core/actor";

let Hidden = definePrefab([], { name: "Hidden" });
let Other = definePrefab([], { name: "Other" });
Hidden = definePrefab([]);
Other = definePrefab([]);
export const seen = Hidden ?? Other;

export const kept = (/*@map*/ keptMark) => keptMark;
