import { useMeshCollider } from "@gwenjs/physics3d";
export const anchor = "./anchor.glb";
export const ok = useMeshCollider({ __bvhUrl: import.meta.env.BASE_URL + "bvh-d2cbac40.bin" });
export const byParam = "./a.glb";
export function f1(byParam: string) {
  return useMeshCollider(byParam);
}
export const byLet = "./a.glb";
export function f2() {
  let byLet = "./a.glb";
  byLet = "./b.glb";
  return useMeshCollider(byLet);
}
export const byEnum = "./a.glb";
export function f6() {
  enum byEnum {
    A,
  }
  return useMeshCollider(byEnum);
}
export const byImportEquals = "./a.glb";
export namespace N1 {
  import byImportEquals = M.x;
  export const a = useMeshCollider(byImportEquals);
}
export const byNamespace = "./a.glb";
export namespace N2 {
  namespace byNamespace {
    export const x = 1;
  }
  export const a = useMeshCollider(byNamespace);
}
