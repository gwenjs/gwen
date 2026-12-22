import { definePrefab } from "@gwenjs/core/actor";

let Hidden = definePrefab([]);
// oxlint-disable-next-line no-var
var Other = definePrefab([]);
Hidden = definePrefab([]);
export const seen = Hidden ?? Other;

export const kept = (/*@map*/ keptMark) => keptMark;
