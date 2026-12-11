import { Types, type EntityId } from "@gwenjs/schema";
import { defineComponent } from "#gwen/core";
import type { GwenEngine } from "#gwen/core";
import "@gwenjs/physics2d";
import { Physics2DPlugin } from "@gwenjs/physics2d";
import { createPhysicsKinematicSyncSystem } from "@gwenjs/physics2d";
import type { Physics2DAPI } from "@gwenjs/physics2d";
import { runPhysicsConformance, type Vec } from "./physics-conformance.js";

const Position2D = defineComponent({
  name: "position",
  schema: { x: Types.f32, y: Types.f32 },
});

let physics: Physics2DAPI | undefined;
let engine: GwenEngine | undefined;

function requirePhysics(): Physics2DAPI {
  if (physics === undefined || engine === undefined) {
    throw new Error("physics2d adapter used before install");
  }
  return physics;
}

runPhysicsConformance({
  variant: "physics2d",
  async install(next: GwenEngine, gravity: number): Promise<void> {
    engine = next;
    await next.use(Physics2DPlugin({ pixelsPerMeter: 1, gravity: { x: 0, y: gravity } }));
    physics = next.inject("physics2d");
  },
  async installKinematicSync(next: GwenEngine): Promise<void> {
    await next.use(createPhysicsKinematicSyncSystem({ positionComponent: Position2D }));
  },
  createDynamicBody(id: EntityId, at: Vec, collider: boolean): void {
    const api = requirePhysics();
    api.addRigidBody(id, "dynamic", at.x, at.y);
    if (collider) api.addBoxCollider(id, 0.5, 0.5);
  },
  createKinematicBody(id: EntityId, at: Vec): void {
    const api = requirePhysics();
    engine?.addComponent(id, Position2D, { x: at.x, y: at.y });
    api.addRigidBody(id, "kinematic", at.x, at.y);
  },
  moveEcs(id: EntityId, to: Vec): void {
    engine?.addComponent(id, Position2D, { x: to.x, y: to.y });
  },
  position(id: EntityId): Vec | null {
    const found = requirePhysics().getPosition(id);
    if (found === null) return null;
    return { x: found.x, y: found.y };
  },
  removeBody(id: EntityId): void {
    requirePhysics().removeBody(id);
  },
  contactCount(): number {
    return requirePhysics().getCollisionContacts().length;
  },
});
