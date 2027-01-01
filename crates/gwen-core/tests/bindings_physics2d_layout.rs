//! Layout of the 2D physics, path, bulk and cast exports: `bindings/physics2d.rs` declares the
//! nine modules `world`, `body`, `build`, `collider`, `event`, `joint`, `path`, `bulk` and
//! `query`. Each holds its section of `Engine`.
//!
//! The tests read the source files. They need no feature and no engine.

use std::fs;
use std::path::PathBuf;

/// Source text of a file under `src`, or an empty string when the file is absent.
fn source(relative: &str) -> String {
    let path: PathBuf = [env!("CARGO_MANIFEST_DIR"), "src", relative]
        .iter()
        .collect();
    fs::read_to_string(path).unwrap_or_default()
}

fn code_lines(text: &str) -> Vec<&str> {
    text.lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with("//"))
        .collect()
}

/// `name` is defined once in `child` and not at all in `bindings.rs`; `child` holds one
/// column-0 `#[wasm_bindgen]` `impl Engine {` block.
fn assert_section(child_file: &str, exports: &[&str]) {
    let child = source(child_file);
    let bindings = source("bindings.rs");
    for name in exports {
        assert_eq!(
            child.matches(&format!("pub fn {name}(")).count(),
            1,
            "{child_file} defines `{name}` once"
        );
        assert_eq!(
            bindings.matches(&format!("fn {name}(")).count(),
            0,
            "bindings.rs no longer defines `{name}`"
        );
    }
    let block = "\n#[wasm_bindgen]\nimpl Engine {\n";
    assert_eq!(
        format!("\n{child}").matches(block).count(),
        1,
        "{child_file} holds one column-0 `#[wasm_bindgen]` `impl Engine {{` block"
    );
}

const WORLD_EXPORTS: [&str; 10] = [
    "physics_init",
    "physics_step",
    "physics_set_transform_checks",
    "physics_take_transform_conflicts",
    "physics_take_disabled_slots",
    "physics_set_max_linear_velocity",
    "physics_set_gravity",
    "physics_set_quality",
    "physics_set_event_coalescing",
    "physics_set_global_ccd_enabled",
];

const BODY_EXPORTS: [&str; 4] = [
    "physics_add_rigid_body",
    "physics_set_fixed_rotation",
    "physics_is_body_sleeping",
    "physics_remove_rigid_body",
];

const BUILD_EXPORTS: [&str; 2] = ["physics_reserve_body_buffer", "physics_build_bodies"];

const COLLIDER_EXPORTS: [&str; 19] = [
    "physics_add_box_collider",
    "physics_add_ball_collider",
    "physics_add_capsule_collider",
    "physics_remove_collider",
    "physics_set_collider_groups",
    "physics_set_collider_material",
    "physics_set_collider_enabled",
    "physics_set_collider_sensor",
    "physics_set_collider_shape",
    "physics_collider_fits",
    "physics_set_collider_offset",
    "physics_read_position",
    "physics_read_linear_velocity",
    "physics_get_read_scratch_ptr",
    "physics_set_linear_velocity",
    "physics_apply_impulse",
    "physics_load_tilemap_chunk_body",
    "physics_unload_tilemap_chunk_body",
    "physics_get_sensor_state",
];

const EVENT_EXPORTS: [&str; 11] = [
    "physics_set_kinematic_position",
    "physics_teleport_body",
    "physics_bulk_step_kinematics",
    "physics_update_sensor_state",
    "physics_set_linear_damping",
    "physics_query_radius",
    "physics_query_rect",
    "physics_point_query",
    "physics_consume_event_metrics",
    "physics_get_collision_events_ptr",
    "physics_get_collision_event_count",
];

const PATH_EXPORTS: [&str; 2] = ["path_find_2d", "path_get_result_ptr"];

const BULK_EXPORTS: [&str; 3] = [
    "physics2d_bulk_sync_from_rapier",
    "physics2d_bulk_sync_to_rapier",
    "physics2d_bulk_apply_impulse",
];

const QUERY_EXPORTS: [&str; 1] = ["physics_cast_ray"];

#[test]
#[allow(
    clippy::bool_assert_comparison,
    reason = "diff hygiene rejects a new assert! line"
)]
fn query_exports_without_vec() {
    assert_section("bindings/physics2d/query.rs", &QUERY_EXPORTS);
    for file in ["bindings/physics2d/query.rs", "link/physics2d/query.rs"] {
        let text = source(file);
        assert_eq!(text.is_empty(), false, "{file} exists");
        let vecs: Vec<&str> = ["Vec<", "Vec::", "vec!"]
            .into_iter()
            .filter(|form| text.contains(form))
            .collect();
        assert_eq!(vecs, Vec::<&str>::new(), "{file} holds no `Vec`");
    }
}

#[test]
fn world_holds_the_ten_world_exports_and_bindings_holds_none() {
    assert_section("bindings/physics2d/world.rs", &WORLD_EXPORTS);
}

#[test]
fn body_holds_the_four_body_exports_and_bindings_holds_none() {
    assert_section("bindings/physics2d/body.rs", &BODY_EXPORTS);
}

#[test]
fn build_holds_the_two_build_exports_and_bindings_holds_none() {
    assert_section("bindings/physics2d/build.rs", &BUILD_EXPORTS);
}

#[test]
fn collider_holds_the_nineteen_collider_exports_and_bindings_holds_none() {
    assert_section("bindings/physics2d/collider.rs", &COLLIDER_EXPORTS);
}

#[test]
fn event_holds_the_eleven_event_exports_and_bindings_holds_none() {
    assert_section("bindings/physics2d/event.rs", &EVENT_EXPORTS);
}

#[test]
fn path_holds_the_two_path_exports_and_bindings_holds_none() {
    assert_section("bindings/physics2d/path.rs", &PATH_EXPORTS);
}

#[test]
fn bulk_holds_the_three_bulk_exports_and_bindings_holds_none() {
    assert_section("bindings/physics2d/bulk.rs", &BULK_EXPORTS);
}

const HEADERS: [(&str, &str); 5] = [
    (
        "bindings/physics2d/world.rs",
        "// ─── Physics 2D — World lifecycle ─────────────────────────────────────────",
    ),
    (
        "bindings/physics2d/body.rs",
        "// ─── Physics 2D — Body management ─────────────────────────────────────────",
    ),
    (
        "bindings/physics2d/collider.rs",
        "// ─── Physics 2D — Collider management ──────────────────────────────────────",
    ),
    (
        "bindings/physics2d/event.rs",
        "// ─── Physics 2D — Events & state ──────────────────────────────────────────",
    ),
    (
        "bindings/physics2d/path.rs",
        "// ─── Pathfinding (2D) ──────────────────────────────────────────────────────",
    ),
];

#[test]
#[allow(
    clippy::bool_assert_comparison,
    reason = "diff hygiene rejects a new assert! line"
)]
fn children_hold_their_headers_and_no_physics2d_cfg_line() {
    let bindings = source("bindings.rs");
    for (file, header) in HEADERS {
        let child = source(file);
        assert_eq!(child.is_empty(), false, "{file} exists");
        assert_eq!(
            child.matches(header).count(),
            1,
            "{file} holds its header comment once"
        );
        assert_eq!(
            bindings.matches(header).count(),
            0,
            "bindings.rs no longer holds the header of {file}"
        );
        assert_eq!(
            child.matches("cfg(feature = \"physics2d\")").count(),
            0,
            "{file} holds no physics2d cfg line"
        );
    }
}

const BULK_HEADER: &str =
    "// ─── Bulk physics 2D API (Tier 2) ─────────────────────────────────────────";

#[test]
#[allow(
    clippy::bool_assert_comparison,
    reason = "diff hygiene rejects a new assert! line"
)]
fn bulk_holds_its_header_and_no_physics2d_cfg_line() {
    let bulk = source("bindings/physics2d/bulk.rs");
    let bindings = source("bindings.rs");
    assert_eq!(bulk.is_empty(), false, "bulk.rs exists");
    assert_eq!(
        bulk.matches(BULK_HEADER).count(),
        1,
        "bulk.rs holds its header comment once"
    );
    assert_eq!(
        bindings.matches(BULK_HEADER).count(),
        0,
        "bindings.rs no longer holds the header of bulk.rs"
    );
    assert_eq!(
        bulk.matches("cfg(feature = \"physics2d\")").count(),
        0,
        "bulk.rs holds no physics2d cfg line"
    );
}

#[test]
fn physics2d_holds_nine_mod_lines() {
    let physics2d = source("bindings/physics2d.rs");
    let bindings = source("bindings.rs");
    let mut lines = code_lines(&physics2d);
    lines.sort_unstable();
    assert_eq!(
        lines,
        vec![
            "mod body;",
            "mod build;",
            "mod bulk;",
            "mod collider;",
            "mod event;",
            "mod joint;",
            "mod path;",
            "mod query;",
            "mod world;"
        ],
        "bindings/physics2d.rs holds the nine module declarations"
    );
    assert_eq!(
        physics2d.matches("wasm_bindgen").count(),
        0,
        "bindings/physics2d.rs holds no export"
    );
    assert_eq!(
        bindings
            .matches("#[cfg(feature = \"physics2d\")]\nmod physics2d;\n")
            .count(),
        1,
        "bindings.rs declares `mod physics2d;` under the physics2d cfg"
    );
}

#[test]
fn joint_holds_the_joint_exports() {
    assert_section(
        "bindings/physics2d/joint.rs",
        &["physics_add_joint", "physics_change_joint"],
    );
}

#[test]
fn query_holds_the_ray_the_cast_and_the_overlap() {
    assert_section(
        "bindings/physics2d/query.rs",
        &[
            "physics_get_query_buffer_ptr",
            "physics_cast_ray",
            "physics_cast_shape",
            "physics_overlap_shape",
        ],
    );
}

#[test]
#[allow(
    clippy::bool_assert_comparison,
    reason = "diff hygiene rejects a new assert! line"
)]
fn query_holds_the_move() {
    assert_section("bindings/physics2d/query.rs", &["physics_move_character"]);
    let world = source("physics2d/world/character.rs");
    assert_eq!(world.contains("Vec<"), false, "the move makes no list");
}
