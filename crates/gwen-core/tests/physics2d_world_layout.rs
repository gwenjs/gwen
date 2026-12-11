//! Where the 2D world step section lives. Source files are read as text.
//!
//! Native only. Run with `--features physics2d`. A missing file reads as empty, so an item that
//! is not defined where it should be fails the assertion about that item.

#![cfg(feature = "physics2d")]

use std::fs;
use std::path::PathBuf;

const STEP_ITEMS: [&str; 17] = [
    "collision_record",
    "is_body_enabled",
    "take_disabled_slots",
    "set_max_linear_velocity",
    "step",
    "guard_dynamic_bodies",
    "record_rapier_quarantine",
    "take_filled_poses",
    "restore_pose_scratch",
    "linear_state_is_non_finite",
    "translation_leaves_world",
    "predicted_position_leaves_world",
    "axis_is_zero",
    "linear_speed_exceeds",
    "scale_linvel",
    "sort_disabled_pairs_by_slot",
    "disable_recorded",
];

fn source(relative: &str) -> String {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("src/physics2d")
        .join(relative);
    fs::read_to_string(path).unwrap_or_default()
}

/// Number of lines that define `fn <name>(`, with any `pub(..)` prefix.
fn definitions(text: &str, name: &str) -> usize {
    let head = format!("fn {name}(");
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
            rest.starts_with(&head)
        })
        .count()
}

fn assert_lives_in(items: &[&str], home: &str) {
    let parent = source("world.rs");
    let child = source(home);
    for name in items {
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
fn step_items_live_in_world_step() {
    assert_lives_in(&STEP_ITEMS, "world/step.rs");
}
