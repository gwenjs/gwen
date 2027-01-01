import type { Physics2DWasmBridge } from "./wasm-exports.generated";

/**
 * `Physics2DWasmBridge` export names every game needs, in interface order
 * (`wasm-exports.generated.ts`, sorted). Setup checks this list once through the surface.
 */
export const PHYSICS2D_WASM_EXPORTS = [
  "path_find_2d",
  "path_get_result_ptr",
  "physics2d_bulk_apply_impulse",
  "physics2d_bulk_sync_from_rapier",
  "physics2d_bulk_sync_to_rapier",
  "physics_add_ball_collider",
  "physics_add_box_collider",
  "physics_add_capsule_collider",
  "physics_add_rigid_body",
  "physics_apply_impulse",
  "physics_build_bodies",
  "physics_bulk_step_kinematics",
  "physics_consume_event_metrics",
  "physics_get_collision_event_count",
  "physics_get_collision_events_ptr",
  "physics_get_read_scratch_ptr",
  "physics_get_sensor_state",
  "physics_init",
  "physics_load_tilemap_chunk_body",
  "physics_point_query",
  "physics_query_radius",
  "physics_query_rect",
  "physics_read_linear_velocity",
  "physics_read_position",
  "physics_remove_collider",
  "physics_remove_rigid_body",
  "physics_reserve_body_buffer",
  "physics_set_collider_enabled",
  "physics_set_collider_groups",
  "physics_set_collider_material",
  "physics_set_collider_sensor",
  "physics_set_collider_shape",
  "physics_set_event_coalescing",
  "physics_set_fixed_rotation",
  "physics_set_global_ccd_enabled",
  "physics_set_kinematic_position",
  "physics_set_linear_damping",
  "physics_set_linear_velocity",
  "physics_set_max_linear_velocity",
  "physics_set_quality",
  "physics_set_transform_checks",
  "physics_step",
  "physics_take_disabled_slots",
  "physics_take_transform_conflicts",
  "physics_teleport_body",
  "physics_unload_tilemap_chunk_body",
  "physics_update_sensor_state",
] as const satisfies readonly (keyof Physics2DWasmBridge)[];

/** The export of `useGravity`. A list of its own, so that a bundle drops it when nothing calls it. */
export const PHYSICS2D_GRAVITY_EXPORTS = [
  "physics_set_gravity",
] as const satisfies readonly (keyof Physics2DWasmBridge)[];

/** The exports that test and move one live collider. A list of its own, as for gravity. */
export const PHYSICS2D_FIT_EXPORTS = [
  "physics_collider_fits",
  "physics_set_collider_offset",
] as const satisfies readonly (keyof Physics2DWasmBridge)[];

/**
 * The cast export names. A second list, so that a bundle drops it when nothing casts.
 * `physics_is_body_sleeping` is in neither list: only the dev source of `physics2d:debug` calls it.
 */
export const PHYSICS2D_CAST_EXPORTS = [
  "physics_add_joint",
  "physics_cast_ray",
  "physics_cast_shape",
  "physics_change_joint",
  "physics_get_query_buffer_ptr",
  "physics_move_character",
  "physics_overlap_shape",
] as const satisfies readonly (keyof Physics2DWasmBridge)[];
