import type * as Root from "../../src/index.js";

type AddBodyOpts = NonNullable<Parameters<Root.Physics2DAPI["addRigidBody"]>[4]>;
const _fixedRotationAccepted: "fixedRotation" extends keyof AddBodyOpts ? true : never = true;
void _fixedRotationAccepted;
