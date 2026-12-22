import { definePrefab } from "@gwenjs/core/actor";

let Hidden = definePrefab([], { name: "Hidden" });
var Other = definePrefab([], { name: "Other" });
Hidden = definePrefab([]);
export const seen = Hidden ?? Other;

export const kept = (/*@map*/ keptMark) => keptMark;
