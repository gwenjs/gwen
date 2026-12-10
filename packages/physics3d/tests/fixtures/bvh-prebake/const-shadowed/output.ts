import { useMeshCollider } from "@gwenjs/physics3d";
const anchor = "./anchor.glb";
export const ok = useMeshCollider({ __bvhUrl: import.meta.env.BASE_URL + "bvh-d2cbac40.bin" });
const byParam = "./a.glb";
export function f1(byParam: string) {
  return useMeshCollider(byParam);
}
const byLet = "./a.glb";
export function f2() {
  let byLet = "./a.glb";
  return useMeshCollider(byLet);
}
const byBlock = "./a.glb";
export function f3() {
  {
    var byBlock = "./gone.glb";
  }
  return useMeshCollider(byBlock);
}
const byFor = "./a.glb";
export function f4() {
  for (var byFor = "./gone.glb"; false; ) {}
  return useMeshCollider(byFor);
}
const byIf = "./a.glb";
export function f5() {
  if (c) {
    var byIf = "./gone.glb";
  }
  return useMeshCollider(byIf);
}
const byEnum = "./a.glb";
export function f6() {
  enum byEnum {
    A,
  }
  return useMeshCollider(byEnum);
}
const byPattern = "./a.glb";
export function f7() {
  {
    var { byPattern } = o;
  }
  return useMeshCollider(byPattern);
}
const byImportEquals = "./a.glb";
namespace N1 {
  import byImportEquals = M.x;
  export const a = useMeshCollider(byImportEquals);
}
const byNamespace = "./a.glb";
namespace N2 {
  namespace byNamespace {
    export const x = 1;
  }
  export const a = useMeshCollider(byNamespace);
}
const byDotted = "./a.glb";
namespace N3 {
  namespace byDotted.q {
    export const x = 1;
  }
  export const a = useMeshCollider(byDotted);
}
