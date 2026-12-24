import type { Physics2DWasmBridge } from "../../src/plugin/wasm-surface";

const none = (): void => undefined;
const zero = (): number => 0;
const yes = (): boolean => true;
const slots = (): Uint32Array => new Uint32Array();

/**
 * Every physics2d export, in interface order, as a typed no-op.
 * `physics_set_max_linear_velocity` answers `1` (the cap is stored).
 * `physics_add_rigid_body` answers `1`, a body handle.
 */
export const fullBridge = {
  physics_init: none,
  physics_step: none,
  physics_teleport_body: none,
  physics_set_transform_checks: none,
  physics_take_transform_conflicts: slots,
  physics_take_disabled_slots: slots,
  physics_set_max_linear_velocity: () => 1,
  physics_set_quality: none,
  physics_set_global_ccd_enabled: none,
  physics_set_event_coalescing: none,
  physics_add_rigid_body: () => 1,
  physics_set_fixed_rotation: none,
  physics_add_box_collider: none,
  physics_add_ball_collider: none,
  physics_add_capsule_collider: none,
  physics_remove_collider: none,
  physics_set_collider_groups: none,
  physics_set_collider_material: none,
  physics_set_collider_enabled: none,
  physics_set_collider_sensor: none,
  physics_set_collider_shape: none,
  physics_remove_rigid_body: none,
  physics_reserve_body_buffer: zero,
  physics_build_bodies: none,
  physics_set_kinematic_position: () => 1,
  physics_bulk_step_kinematics: zero,
  physics_apply_impulse: none,
  physics_set_linear_velocity: () => 1,
  physics2d_bulk_apply_impulse: none,
  physics2d_bulk_sync_from_rapier: slots,
  physics2d_bulk_sync_to_rapier: none,
  physics_read_position: yes,
  physics_read_linear_velocity: yes,
  physics_get_read_scratch_ptr: zero,
  physics_get_sensor_state: slots,
  physics_set_linear_damping: none,
  physics_query_radius: slots,
  physics_query_rect: slots,
  physics_point_query: slots,
  physics_update_sensor_state: none,
  physics_load_tilemap_chunk_body: zero,
  physics_unload_tilemap_chunk_body: none,
  physics_get_collision_events_ptr: zero,
  physics_get_collision_event_count: zero,
  physics_consume_event_metrics: slots,
  path_find_2d: zero,
  path_get_result_ptr: zero,
} satisfies Partial<Physics2DWasmBridge>;
