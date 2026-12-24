//! Layout of the 3D joint and event exports: `bindings/physics3d/joint.rs` holds the joint
//! exports, `event.rs` the sensor, quality, coalescing and event exports. `bindings/physics3d.rs` holds
//! the two body helpers.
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

const JOINT_EXPORTS: [&str; 9] = [
    "physics3d_add_fixed_joint",
    "physics3d_add_revolute_joint",
    "physics3d_add_prismatic_joint",
    "physics3d_add_ball_joint",
    "physics3d_add_spring_joint",
    "physics3d_remove_joint",
    "physics3d_set_joint_motor_velocity",
    "physics3d_set_joint_motor_position",
    "physics3d_set_joint_enabled",
];

const EVENT_EXPORTS: [&str; 8] = [
    "physics3d_get_sensor_state",
    "physics3d_update_sensor_state",
    "physics3d_set_quality",
    "physics3d_set_event_coalescing",
    "physics3d_get_collision_events_ptr",
    "physics3d_get_collision_event_count",
    "physics3d_consume_events",
    "physics3d_take_dropped_events",
];

const JOINTS_HEADER: &str =
    "// ─── Physics 3D — Joints (RFC-08) ─────────────────────────────────────────";
const GETTERS_HEADER: &str =
    "// ─── Physics 3D — Getters (read-only) ─────────────────────────────────────";
const EVENTS_HEADER: &str =
    "// ─── Physics 3D — Events ─────────────────────────────────────────────────";

/// Assert that `file` defines each export once, that `bindings.rs` defines none, and that the
/// file holds one column-0 `#[wasm_bindgen]` `impl Engine {` block.
fn assert_exports_moved(file: &str, exports: &[&str]) {
    let text = source(file);
    let bindings = source("bindings.rs");
    for name in exports {
        assert_eq!(
            text.matches(&format!("pub fn {name}(")).count(),
            1,
            "{file} defines `{name}` once"
        );
        assert_eq!(
            bindings.matches(&format!("fn {name}(")).count(),
            0,
            "bindings.rs no longer defines `{name}`"
        );
    }
    let block = "\n#[wasm_bindgen]\nimpl Engine {\n";
    assert_eq!(
        format!("\n{text}").matches(block).count(),
        1,
        "{file} holds one column-0 `#[wasm_bindgen]` `impl Engine {{` block"
    );
}

#[test]
fn joint_holds_the_nine_joint_exports_and_bindings_holds_none() {
    assert_exports_moved("bindings/physics3d/joint.rs", &JOINT_EXPORTS);
}

#[test]
fn event_holds_the_eight_event_exports_and_bindings_holds_none() {
    assert_exports_moved("bindings/physics3d/event.rs", &EVENT_EXPORTS);
}

#[test]
#[allow(
    clippy::bool_assert_comparison,
    reason = "diff hygiene rejects a new assert! line"
)]
fn joint_and_event_hold_their_headers_no_cfg_line_and_helpers_live_in_physics3d() {
    let bindings = source("bindings.rs");
    let physics3d = source("bindings/physics3d.rs");
    let joint = source("bindings/physics3d/joint.rs");
    let event = source("bindings/physics3d/event.rs");
    assert_eq!(joint.is_empty(), false, "joint.rs exists");
    assert_eq!(event.is_empty(), false, "event.rs exists");
    assert_eq!(
        joint.matches(JOINTS_HEADER).count(),
        1,
        "joint.rs holds the Joints header once"
    );
    for header in [GETTERS_HEADER, EVENTS_HEADER] {
        assert_eq!(
            event.matches(header).count(),
            1,
            "event.rs holds the header `{header}` once"
        );
    }
    assert_eq!(
        event.find(GETTERS_HEADER) < event.find(EVENTS_HEADER),
        true,
        "event.rs holds the Getters header before the Events header"
    );
    for header in [JOINTS_HEADER, GETTERS_HEADER, EVENTS_HEADER] {
        assert_eq!(
            bindings.matches(header).count(),
            0,
            "bindings.rs no longer holds the header `{header}`"
        );
    }
    for (file, text) in [("joint.rs", &joint), ("event.rs", &event)] {
        assert_eq!(
            text.matches("cfg(feature = \"physics3d\")").count(),
            0,
            "{file} holds no physics3d cfg line"
        );
        for helper in ["body_found", "check_body_kind"] {
            assert_eq!(
                text.matches(&format!("fn {helper}(")).count(),
                0,
                "{file} does not define `{helper}`"
            );
        }
    }
    for helper in ["body_found", "check_body_kind"] {
        assert_eq!(
            bindings.matches(&format!("fn {helper}(")).count(),
            0,
            "bindings.rs does not define `{helper}`"
        );
        assert_eq!(
            physics3d.matches(&format!("fn {helper}(")).count(),
            1,
            "physics3d.rs defines `{helper}` once"
        );
    }
}
