//! Where the 3D world helpers live. Source files are read as text.
//!
//! Native only. Run with `--features physics3d`. A missing file reads as empty, so a helper that
//! is not defined where it should be fails the assertion about that helper.

#![cfg(feature = "physics3d")]

use std::fs;
use std::path::PathBuf;

const TAIL_VALIDATE_HELPERS: [&str; 3] = [
    "buffer_mismatch",
    "reject_query_coordinate",
    "linear_state_is_non_finite",
];

const TAIL_SHAPE_BUILDERS: [&str; 1] = ["convex_builder"];

const VALIDATE_HELPERS: [&str; 22] = [
    "check_joint_values",
    "non_finite_joint",
    "check_joint_limits",
    "invalid_collider",
    "check_collider_coefficient",
    "check_collider_coordinate",
    "check_collider_size",
    "check_collider_density",
    "check_cc_skin_width",
    "check_collider_params",
    "check_bulk_len",
    "reject_step_delta",
    "reject_query_direction",
    "reject_query_max_dist",
    "translation_leaves_world",
    "predicted_position_leaves_world",
    "axis_is_zero",
    "component_over_largest",
    "linear_speed_exceeds",
    "scale_linvel",
    "sort_disabled_pairs_by_slot",
    "disable_recorded",
];

const SHAPE_BUILDERS: [&str; 5] = [
    "heightfield_builder",
    "trimesh_builder",
    "bvh_builder",
    "decoded_mesh_is_valid",
    "compound_part",
];

const HIT_ITEMS: [&str; 3] = ["collision_record", "side_of", "touch_of"];

const STEP_ITEMS: [&str; 14] = [
    "is_body_enabled",
    "take_disabled_slots",
    "set_max_linear_velocity",
    "reject_cast_ray",
    "reject_project_point",
    "reject_cast_shape",
    "step",
    "guard_dynamic_bodies",
    "write_dynamic_poses",
    "take_filled_dynamic_poses",
    "restore_dynamic_pose_scratch",
    "record_rapier_quarantine",
    "update_sensor_states_from_events",
    "is_sensor_collider",
];

const BODY_ITEMS: [&str; 11] = [
    "add_body",
    "remove_body",
    "has_body",
    "get_body_state",
    "set_body_state",
    "get_linear_velocity",
    "set_linear_velocity",
    "get_angular_velocity",
    "set_angular_velocity",
    "apply_impulse",
    "apply_angular_impulse",
];

const COLLIDER_ITEMS: [&str; 4] = [
    "add_box_collider",
    "add_sphere_collider",
    "add_capsule_collider",
    "remove_collider",
];

const MESH_ITEMS: [&str; 6] = [
    "add_heightfield_collider",
    "update_heightfield_collider",
    "add_mesh_collider",
    "rebuild_mesh_collider",
    "add_convex_collider",
    "load_bvh_collider",
];

const BATCH_ITEMS: [&str; 2] = ["bulk_add_static_boxes", "add_compound_collider"];

const KINEMATIC_ITEMS: [&str; 3] = [
    "set_kinematic_position",
    "bulk_step_kinematics",
    "bulk_step_kinematic_rotations",
];

const FORCE_ITEMS: [&str; 12] = [
    "add_force",
    "add_torque",
    "add_force_at_point",
    "set_gravity_scale",
    "get_gravity_scale",
    "set_ccd_enabled",
    "lock_translations",
    "lock_rotations",
    "set_body_sleeping",
    "is_body_sleeping",
    "wake_all",
    "set_body_solver_iterations",
];

const QUERY_ITEMS: [&str; 7] = [
    "decode_shape",
    "make_query_filter",
    "query_pipeline",
    "cast_ray",
    "cast_shape",
    "overlap_shape",
    "project_point",
];

const JOINT_ITEMS: [&str; 12] = [
    "joint_bodies",
    "require_joint",
    "register_joint",
    "add_fixed_joint",
    "add_revolute_joint",
    "add_prismatic_joint",
    "add_ball_joint",
    "add_spring_joint",
    "remove_joint",
    "set_joint_motor_velocity",
    "set_joint_motor_position",
    "set_joint_enabled",
];

const CHARACTER_ITEMS: [&str; 7] = [
    "add_character_controller",
    "take_cc_slot",
    "character_controller_count",
    "write_cc_no_hit",
    "write_cc_hit",
    "character_controller_move",
    "remove_character_controller",
];

const CHARACTER_COMERS_ITEMS: [&str; 4] =
    ["move_cast", "still_speed", "none_comes", "push_by_comers"];

const CHARACTER_GROUND_ITEMS: [&str; 3] = ["ground_under", "step_ahead", "length"];

fn source(relative: &str) -> String {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("src/physics3d")
        .join(relative);
    fs::read_to_string(path).unwrap_or_default()
}

/// Number of lines that define `fn <name>(` or `fn <name><`, with any `pub(..)` prefix.
fn definitions(text: &str, name: &str) -> usize {
    let head = format!("fn {name}");
    text.lines()
        .filter(|line| {
            let mut rest = line.trim_start();
            if let Some(after) = rest.strip_prefix("pub") {
                rest = match after.strip_prefix('(') {
                    Some(inner) => inner.split_once(')').map_or("", |(_, tail)| tail),
                    None => after,
                }
                .trim_start();
            }
            rest.strip_prefix(&head)
                .is_some_and(|tail| tail.starts_with('(') || tail.starts_with('<'))
        })
        .count()
}

/// The names of the fields of `struct name`, in order. Empty when `text` has no such struct.
fn fields_of(text: &str, name: &str) -> Vec<String> {
    let head = format!("struct {name} {{");
    text.lines()
        .skip_while(|line| !line.ends_with(&head))
        .skip(1)
        .take_while(|line| *line != "}")
        .map(str::trim)
        .filter(|line| !line.starts_with("//"))
        .filter_map(|line| line.split_once(':'))
        .map(|(field, _)| field.rsplit(' ').next().unwrap_or_default().to_owned())
        .collect()
}

fn assert_lives_in(helpers: &[&str], home: &str) {
    let parent = source("world.rs");
    let child = source(home);
    for name in helpers {
        let in_child = definitions(&child, name);
        assert_eq!(
            in_child, 1,
            "`fn {name}(` must be defined once in {home}, found {in_child}"
        );
        let in_parent = definitions(&parent, name);
        assert_eq!(
            in_parent, 0,
            "`fn {name}(` must not be defined in world.rs, found {in_parent}"
        );
    }
}

#[test]
fn tail_helpers_live_in_their_world_files() {
    assert_lives_in(&TAIL_VALIDATE_HELPERS, "world/validate.rs");
    assert_lives_in(&TAIL_SHAPE_BUILDERS, "world/shapes.rs");
}

#[test]
fn validate_helpers_live_in_world_validate() {
    assert_lives_in(&VALIDATE_HELPERS, "world/validate.rs");
}

#[test]
fn shape_builders_live_in_world_shapes() {
    assert_lives_in(&SHAPE_BUILDERS, "world/shapes.rs");
}

#[test]
fn step_items_live_in_world_step() {
    assert_lives_in(&STEP_ITEMS, "world/step.rs");
}

#[test]
fn hit_items_live_in_world_hit() {
    assert_lives_in(&HIT_ITEMS, "world/hit.rs");
}

#[test]
fn body_items_live_in_world_bodies() {
    assert_lives_in(&BODY_ITEMS, "world/bodies.rs");
}

#[test]
fn collider_items_live_in_world_colliders() {
    assert_lives_in(&COLLIDER_ITEMS, "world/colliders.rs");
}

#[test]
fn batch_items_live_in_world_batch() {
    assert_lives_in(&BATCH_ITEMS, "world/batch.rs");
}

#[test]
fn mesh_items_live_in_world_meshes() {
    assert_lives_in(&MESH_ITEMS, "world/meshes.rs");
}

#[test]
fn kinematic_items_live_in_world_kinematic() {
    assert_lives_in(&KINEMATIC_ITEMS, "world/kinematic.rs");
}

#[test]
fn force_items_live_in_world_forces() {
    assert_lives_in(&FORCE_ITEMS, "world/forces.rs");
}

#[test]
fn query_items_live_in_world_queries() {
    assert_lives_in(&QUERY_ITEMS, "world/queries.rs");
}

#[test]
fn joint_items_live_in_world_joints() {
    assert_lives_in(&JOINT_ITEMS, "world/joints.rs");
}

#[test]
fn character_items_live_in_world_character() {
    assert_lives_in(&CHARACTER_ITEMS, "world/character.rs");
}

#[test]
fn character_comers_items_live_in_world_character_comers() {
    assert_lives_in(&CHARACTER_COMERS_ITEMS, "world/character_comers.rs");
}

#[test]
fn character_ground_items_live_in_world_character_ground() {
    assert_lives_in(&CHARACTER_GROUND_ITEMS, "world/character_ground.rs");

    let character = source("world/character.rs");
    for name in CHARACTER_GROUND_ITEMS {
        let left = definitions(&character, name);
        assert_eq!(left, 0, "`fn {name}(` must not be defined in character.rs");
    }
    let structs = |file: &str| {
        let head = "struct Ground {";
        source(file).lines().filter(|l| l.ends_with(head)).count()
    };
    assert_eq!(
        structs("world/character_ground.rs"),
        1,
        "`Ground` not moved"
    );
    assert_eq!(structs("world/character.rs"), 0, "`Ground` left behind");
    assert_eq!(structs("world.rs"), 0, "`Ground` in world.rs");
    let grace = character.matches("const CLIMB_GRACE:").count();
    assert_eq!(grace, 1, "`CLIMB_GRACE` must stay in character.rs");
}

#[test]
fn character_files_do_not_import_each_other_back() {
    for file in ["world/character_comers.rs", "world/character_ground.rs"] {
        let back = source(file).matches("super::character::").count();
        assert_eq!(back, 0, "{file} must not name `super::character::`");
    }
    let ground = source("world/character_ground.rs");
    for name in ["character_comers", "character_meets"] {
        let named = ground.matches(name).count();
        assert_eq!(named, 0, "character_ground.rs must not name `{name}`");
    }
    let character = source("world/character.rs");
    let reexports = character
        .lines()
        .filter(|l| l.starts_with("pub") && l.contains(" use "))
        .count();
    assert_eq!(reexports, 0, "character.rs must re-export nothing");
}

#[test]
fn the_big_box_cast_knows_only_rapier() {
    let cast = source("world/character_cast.rs");
    let defined = cast.matches("struct NearCasts;").count();
    assert_eq!(defined, 1, "character_cast.rs must define `NearCasts`");
    let reused = cast.matches("unsupported! {").count();
    assert_eq!(reused, 1, "character_cast.rs must use `unsupported!`");
    let words = cast.to_lowercase();
    for word in [
        "physicsworld3d",
        "character",
        "entity",
        "error",
        "use super::*",
        "crate::",
        "macro_rules",
    ] {
        let named = words.matches(word).count();
        assert_eq!(named, 0, "character_cast.rs must not name `{word}`");
    }
}

#[test]
fn hull_knows_only_rapier() {
    let hull = source("world/character_hull.rs");
    let fields = fields_of(&hull, "Hull");
    assert_eq!(fields, ["shape", "local", "own", "groups"]);
    let words = hull.to_lowercase();
    for word in [
        "controller",
        "ground",
        "comers",
        "meets",
        "crate::",
        "super::*",
    ] {
        let named = words.matches(word).count();
        assert_eq!(named, 0, "character_hull.rs must not name `{word}`");
    }
    for line in hull.lines().filter(|l| l.starts_with("use ")) {
        let rapier = u8::from(line.starts_with("use rapier3d::"));
        assert_eq!(rapier, 1, "character_hull.rs imports `{line}`");
    }
}

#[test]
fn controller_is_a_struct() {
    let character = source("world/character.rs");
    let fields = fields_of(&character, "Character");
    assert_eq!(
        fields,
        ["controller", "pushes", "grace", "listening", "facing"]
    );
    let world = source("world.rs");
    let held = world
        .matches("cc_controllers: FxHashMap<u32, Character>,")
        .count();
    assert_eq!(held, 1, "`cc_controllers` must hold `Character`");
}
