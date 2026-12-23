import type { Physics3DWasmBridge } from "../../src/plugin/bridge";

const none = (): void => undefined;
const yes = (): boolean => true;
const zero = (): number => 0;
const kept = (): number => 1;
const bits = (): bigint => 0n;
const floats = (): Float32Array => new Float32Array();
const slots = (): Uint32Array => new Uint32Array();

/**
 * Every `Physics3DWasmBridge` export, in interface order, as a typed no-op.
 * `physics3d_set_max_linear_velocity` answers `1` (the cap is stored).
 * `physics3d_get_cc_sab_ptr` answers `0` (no character-controller view).
 */
export const fullBridge = {
  physics3d_init: none,
  physics3d_step: none,
  physics3d_take_disabled_slots: slots,
  physics3d_set_max_linear_velocity: kept,
  physics3d_set_quality: none,
  physics3d_set_event_coalescing: none,
  physics3d_set_body_solver_iterations: yes,
  physics3d_add_body: yes,
  physics3d_remove_body: yes,
  physics3d_has_body: yes,
  physics3d_get_body_state: floats,
  physics3d_set_body_state: yes,
  physics3d_get_linear_velocity: floats,
  physics3d_set_linear_velocity: yes,
  physics3d_get_angular_velocity: floats,
  physics3d_set_angular_velocity: yes,
  physics3d_apply_impulse: yes,
  physics3d_apply_angular_impulse: yes,
  physics3d_get_body_kind: zero,
  physics3d_set_body_kind: yes,
  physics3d_set_kinematic_position: yes,
  physics3d_bulk_step_kinematics: zero,
  physics3d_bulk_step_kinematic_rotations: zero,
  physics3d_add_box_collider: yes,
  physics3d_add_sphere_collider: yes,
  physics3d_add_capsule_collider: yes,
  physics3d_add_heightfield_collider: yes,
  physics3d_update_heightfield_collider: yes,
  physics3d_add_compound_collider: zero,
  physics3d_remove_collider: yes,
  physics3d_add_mesh_collider: yes,
  physics3d_rebuild_mesh_collider: yes,
  physics3d_load_bvh_collider: yes,
  physics3d_add_convex_collider: yes,
  physics3d_bulk_spawn_static_boxes: zero,
  physics3d_get_sensor_state: bits,
  physics3d_update_sensor_state: none,
  physics3d_get_collision_events_ptr: zero,
  physics3d_get_collision_event_count: zero,
  physics3d_consume_events: none,
  physics3d_add_fixed_joint: zero,
  physics3d_add_revolute_joint: zero,
  physics3d_add_prismatic_joint: zero,
  physics3d_add_ball_joint: zero,
  physics3d_add_spring_joint: zero,
  physics3d_remove_joint: yes,
  physics3d_set_joint_motor_velocity: yes,
  physics3d_set_joint_motor_position: yes,
  physics3d_set_joint_enabled: yes,
  physics3d_add_force: yes,
  physics3d_add_torque: yes,
  physics3d_add_force_at_point: yes,
  physics3d_set_gravity_scale: yes,
  physics3d_get_gravity_scale: zero,
  physics3d_set_ccd_enabled: yes,
  physics3d_lock_translations: yes,
  physics3d_lock_rotations: yes,
  physics3d_set_body_sleeping: yes,
  physics3d_is_body_sleeping: yes,
  physics3d_wake_all: none,
  physics3d_init_navgrid_3d: none,
  physics3d_find_path_3d: zero,
  physics3d_get_path_buffer_ptr_3d: zero,
  physics3d_cast_ray: floats,
  physics3d_cast_shape: floats,
  physics3d_overlap_shape: zero,
  physics3d_project_point: floats,
  physics3d_add_character_controller: zero,
  physics3d_character_controller_move: none,
  physics3d_remove_character_controller: none,
  physics3d_get_cc_sab_ptr: zero,
  physics3d_get_max_cc_entities: zero,
} satisfies Physics3DWasmBridge;
