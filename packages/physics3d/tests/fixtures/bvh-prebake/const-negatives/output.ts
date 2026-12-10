/* oxlint-disable no-var, no-unused-vars */
import { useMeshCollider } from "@gwenjs/physics3d";
import { imported } from "other-lib";
const anchor = "./anchor.glb";
export const ok = useMeshCollider({ __bvhUrl: import.meta.env.BASE_URL + "bvh-d2cbac40.bin" });
var viaVar = "./a.glb";
export const n2 = useMeshCollider(viaVar);
const number = 1;
export const n3 = useMeshCollider(number);
const { destructured } = { destructured: "./a.glb" };
export const n7 = useMeshCollider(destructured);
export const n8 = useMeshCollider(imported);
const target = "./a.glb";
const viaIdentifier = target;
export const n9 = useMeshCollider(viaIdentifier);
const ternary = flag ? "./a.glb" : "./b.glb";
export const n10 = useMeshCollider(ternary);
