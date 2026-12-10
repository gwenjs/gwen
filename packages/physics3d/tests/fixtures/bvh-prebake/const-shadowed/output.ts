/* oxlint-disable no-var, no-unused-vars, prefer-const */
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
const byFor = "./a.glb";
const byIf = "./a.glb";
const byPattern = "./a.glb";
export function hoisted() {
  {
    var byBlock = "./gone.glb";
  }
  for (var byFor = "./gone.glb"; false; ) {}
  if (c) {
    var byIf = "./gone.glb";
  }
  {
    var { byPattern } = o;
  }
  return [
    useMeshCollider(byBlock),
    useMeshCollider(byFor),
    useMeshCollider(byIf),
    useMeshCollider(byPattern),
  ];
}
const byEnum = "./a.glb";
export function f6() {
  enum byEnum {
    A,
  }
  return useMeshCollider(byEnum);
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
