//! The 2D transform logic lives on `EngineCore`; the `Engine` exports only convert and call it.

use gwen_core::engine::EngineCore;
use gwen_core::transform_math::{Mat3, Vec2};
use gwen_core::CoreError;
use std::f32::consts::PI;
use std::fs;
use std::path::Path;

/// Adds one live entity with a unit-scale transform at `(x, y)` and returns its index.
fn spawn_at(core: &mut EngineCore, x: f32, y: f32, rotation: f32) -> Result<u32, CoreError> {
    let index = core.create_entity()?.index();
    core.add_entity_transform(index, x, y, rotation, 1.0, 1.0)?;
    Ok(index)
}

#[test]
fn add_entity_transform_on_a_dead_index_is_not_alive_and_stores_no_node() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    // Slot 2 never held an entity.
    assert_eq!(
        core.add_entity_transform(2, 1.0, 2.0, 0.0, 1.0, 1.0),
        Err(CoreError::EntityNotAlive { index: 2 })
    );
    assert_eq!([core.has_entity_transform(2)], [false]);
    // A deleted entity is refused the same way.
    let id = core.create_entity()?;
    assert_eq!(core.delete_entity(id.index(), id.generation()), Ok(true));
    assert_eq!(
        core.add_entity_transform(id.index(), 1.0, 2.0, 0.0, 1.0, 1.0),
        Err(CoreError::EntityNotAlive { index: id.index() })
    );
    assert_eq!([core.has_entity_transform(id.index())], [false]);
    Ok(())
}

#[test]
fn set_entity_parent_refuses_self_and_cycle_and_keeps_the_hierarchy() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    let a = spawn_at(&mut core, 0.0, 0.0, 0.0)?;
    let b = spawn_at(&mut core, 0.0, 0.0, 0.0)?;
    for keep in [false, true] {
        assert_eq!(
            core.set_entity_parent(a, a, keep),
            Err(CoreError::InvalidParent {
                child: a,
                parent: a
            })
        );
        assert_eq!([core.has_entity_parent(a)], [false]);
    }
    assert_eq!(core.set_entity_parent(b, a, false), Ok(()));
    assert_eq!([core.has_entity_parent(b)], [true]);
    for keep in [false, true] {
        assert_eq!(
            core.set_entity_parent(a, b, keep),
            Err(CoreError::InvalidParent {
                child: a,
                parent: b
            })
        );
        assert_eq!([core.has_entity_parent(a)], [false]);
        assert_eq!([core.has_entity_parent(b)], [true]);
    }
    Ok(())
}

#[test]
fn detach_with_keep_world_pos_keeps_world_x_y_and_rotation() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    let parent = spawn_at(&mut core, 10.0, 5.0, 0.5)?;
    let child = spawn_at(&mut core, 2.0, 3.0, 0.25)?;
    assert_eq!(core.set_entity_parent(child, parent, false), Ok(()));
    core.update_transforms();
    let (x, y, rotation) = (
        core.get_entity_world_x(child),
        core.get_entity_world_y(child),
        core.get_entity_world_rotation(child),
    );
    // The world pose differs from the local one, so the detach has to carry it.
    assert_ne!(x, core.get_entity_local_x(child));
    assert_ne!(y, core.get_entity_local_y(child));
    assert_ne!(rotation, core.get_entity_local_rotation(child));

    assert_eq!(core.set_entity_parent(child, u32::MAX, true), Ok(()));
    core.update_transforms();
    assert_eq!([core.has_entity_parent(child)], [false]);
    assert_eq!(core.get_entity_world_x(child), x);
    assert_eq!(core.get_entity_world_y(child), y);
    assert_eq!(core.get_entity_world_rotation(child), rotation);
    Ok(())
}

#[test]
fn entity_without_a_node_reads_zero_or_false_and_setters_create_none() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    // Entity 0 is live with no transform. Slot 3 never held an entity.
    let live = core.create_entity()?.index();
    for index in [live, 3] {
        core.translate_entity(index, 1.0, 1.0);
        core.set_entity_local_position(index, 1.0, 1.0);
        core.set_entity_local_rotation(index, 1.0);
        core.set_entity_local_scale(index, 2.0, 2.0);
        core.update_transforms();
        assert_eq!(core.get_entity_local_x(index), 0.0);
        assert_eq!(core.get_entity_local_y(index), 0.0);
        assert_eq!(core.get_entity_world_x(index), 0.0);
        assert_eq!(core.get_entity_world_y(index), 0.0);
        assert_eq!(core.get_entity_world_rotation(index), 0.0);
        assert_eq!(core.get_entity_local_rotation(index), 0.0);
        assert_eq!([core.has_entity_parent(index)], [false]);
        assert_eq!([core.has_entity_transform(index)], [false]);
    }
    Ok(())
}

#[test]
fn last_index_works_and_max_entities_index_is_refused() -> Result<(), CoreError> {
    let mut core = EngineCore::new(3)?;
    for _ in 0..3 {
        core.create_entity()?;
    }
    core.add_entity_transform(2, 4.0, 5.0, 0.0, 1.0, 1.0)?;
    assert_eq!([core.has_entity_transform(2)], [true]);
    assert_eq!(core.get_entity_local_x(2), 4.0);
    assert_eq!(core.get_entity_local_y(2), 5.0);

    // max_entities and max_entities + 1 hold nothing.
    for index in [3, 4] {
        assert_eq!(core.get_entity_local_x(index), 0.0);
        assert_eq!(core.get_entity_world_x(index), 0.0);
        assert_eq!([core.has_entity_transform(index)], [false]);
        assert_eq!(
            core.add_entity_transform(index, 1.0, 1.0, 0.0, 1.0, 1.0),
            Err(CoreError::EntityNotAlive { index })
        );
    }
    Ok(())
}

#[test]
fn two_cores_and_a_deleted_entity_keep_separate_transforms() -> Result<(), CoreError> {
    let mut first = EngineCore::new(4)?;
    let mut second = EngineCore::new(4)?;
    let a = spawn_at(&mut first, 1.0, 2.0, 0.0)?;
    let b = spawn_at(&mut second, 7.0, 8.0, 0.0)?;
    assert_eq!(a, b);
    first.update_transforms();
    second.update_transforms();
    assert_eq!(first.get_entity_world_x(a), 1.0);
    assert_eq!(first.get_entity_world_y(a), 2.0);
    assert_eq!(second.get_entity_world_x(b), 7.0);
    assert_eq!(second.get_entity_world_y(b), 8.0);
    first.translate_entity(a, 10.0, 0.0);
    assert_eq!(first.get_entity_local_x(a), 11.0);
    assert_eq!(second.get_entity_local_x(b), 7.0);

    // A deleted entity reads zero and false; the other core is untouched.
    assert_eq!(first.delete_entity(a, 0), Ok(true));
    assert_eq!(first.get_entity_local_x(a), 0.0);
    assert_eq!(first.get_entity_world_y(a), 0.0);
    assert_eq!([first.has_entity_transform(a)], [false]);
    assert_eq!([first.has_entity_parent(a)], [false]);
    assert_eq!([second.has_entity_transform(b)], [true]);
    Ok(())
}

#[test]
fn update_transforms_moves_the_child_world_position() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    let parent = spawn_at(&mut core, 10.0, 0.0, 0.0)?;
    let child = spawn_at(&mut core, 1.0, 0.0, 0.0)?;
    assert_eq!(core.set_entity_parent(child, parent, false), Ok(()));
    core.update_transforms();
    assert_eq!(core.get_entity_world_x(child), 11.0);
    assert_eq!([core.has_entity_parent(child)], [true]);

    core.set_entity_local_position(parent, 20.0, 3.0);
    core.update_transforms();
    assert_eq!(core.get_entity_world_x(child), 21.0);
    assert_eq!(core.get_entity_world_y(child), 3.0);
    Ok(())
}

#[test]
fn world_scale_is_parent_times_child_and_1_without_a_node() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    let parent = core.create_entity()?.index();
    core.add_entity_transform(parent, 0.0, 0.0, 0.0, 2.0, 3.0)?;
    let child = core.create_entity()?.index();
    core.add_entity_transform(child, 0.0, 0.0, 0.0, 5.0, 7.0)?;
    assert_eq!(core.set_entity_parent(child, parent, false), Ok(()));
    core.update_transforms();
    let bare = core.create_entity()?.index();
    let scale = |index| {
        (
            core.get_entity_world_scale_x(index),
            core.get_entity_world_scale_y(index),
        )
    };
    assert_eq!(
        [scale(parent), scale(child), scale(bare)],
        [(2.0, 3.0), (10.0, 21.0), (1.0, 1.0)]
    );
    Ok(())
}

/// A local 2D pose: x, y, rotation, scale x, scale y.
type Local = [f32; 5];

/// The matrix a renderer builds from a pose.
fn matrix_of([x, y, rotation, scale_x, scale_y]: Local) -> Mat3 {
    Mat3::transform(Vec2::new(x, y), rotation, Vec2::new(scale_x, scale_y))
}

/// Adds one node with the local pose `local`, under `parent` when there is one.
fn node(core: &mut EngineCore, parent: Option<u32>, local: Local) -> Result<u32, CoreError> {
    let [x, y, rotation, scale_x, scale_y] = local;
    let index = core.create_entity()?.index();
    core.add_entity_transform(index, x, y, rotation, scale_x, scale_y)?;
    if let Some(parent) = parent {
        core.set_entity_parent(index, parent, false)?;
    }
    Ok(index)
}

/// The world pose read from the core.
fn world(core: &EngineCore, index: u32) -> Local {
    [
        core.get_entity_world_x(index),
        core.get_entity_world_y(index),
        core.get_entity_world_rotation(index),
        core.get_entity_world_scale_x(index),
        core.get_entity_world_scale_y(index),
    ]
}

fn close(got: f32, want: f32) -> bool {
    (got - want).abs() < 1e-4
}

/// The matrix built from the world pose read at `index` is `want`.
fn assert_draws(core: &EngineCore, index: u32, want: Mat3) {
    let got = matrix_of(world(core, index));
    let same = got
        .as_array()
        .iter()
        .zip(want.as_array())
        .all(|(got, want)| close(*got, *want));
    assert_eq!(
        [same],
        [true],
        "read {:?}, want {:?}",
        got.as_array(),
        want.as_array()
    );
}

/// The world matrix of `locals`, the root first.
fn product(locals: &[Local]) -> Mat3 {
    locals.iter().fold(Mat3::identity(), |world, local| {
        world.multiply(matrix_of(*local))
    })
}

const STRAIGHT: Local = [10.0, 0.0, 0.0, 1.0, 1.0];
const MIRRORED_X: Local = [0.0, 0.0, 0.0, -1.0, 1.0];

#[test]
fn a_child_of_a_parent_mirrored_on_x_draws_the_world_matrix() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    let parent = node(&mut core, None, MIRRORED_X)?;
    let child = node(&mut core, Some(parent), STRAIGHT)?;
    core.update_transforms();
    let [x, y, rotation, scale_x, scale_y] = world(&core, child);
    assert_eq!([x, y, scale_x, scale_y], [-10.0, 0.0, 1.0, -1.0]);
    assert_eq!([close(rotation.abs(), PI)], [true], "rotation {rotation}");
    assert_draws(&core, child, product(&[MIRRORED_X, STRAIGHT]));
    Ok(())
}

#[test]
fn a_child_of_a_parent_mirrored_on_y_draws_the_world_matrix() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    let mirrored_y: Local = [0.0, 0.0, 0.0, 1.0, -1.0];
    let parent = node(&mut core, None, mirrored_y)?;
    let child = node(&mut core, Some(parent), STRAIGHT)?;
    core.update_transforms();
    assert_eq!(world(&core, child), [10.0, 0.0, 0.0, 1.0, -1.0]);
    assert_draws(&core, child, product(&[mirrored_y, STRAIGHT]));
    Ok(())
}

#[test]
fn a_mirrored_child_draws_the_world_matrix() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    let turned: Local = [5.0, 2.0, 0.5, 2.0, 2.0];
    let mirrored: Local = [10.0, 3.0, 0.25, -1.5, 0.5];
    let parent = node(&mut core, None, turned)?;
    let child = node(&mut core, Some(parent), mirrored)?;
    core.update_transforms();
    let scale_y = core.get_entity_world_scale_y(child);
    assert_eq!([close(scale_y, -1.0)], [true], "scale y {scale_y}");
    assert_draws(&core, child, product(&[turned, mirrored]));
    Ok(())
}

#[test]
fn a_child_of_a_rotated_mirrored_parent_draws_the_world_matrix() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    let turned_mirror: Local = [4.0, -1.0, 0.7, -2.0, 2.0];
    let turned: Local = [10.0, 3.0, 0.3, 1.5, 0.5];
    let parent = node(&mut core, None, turned_mirror)?;
    let child = node(&mut core, Some(parent), turned)?;
    core.update_transforms();
    let scale_y = core.get_entity_world_scale_y(child);
    assert_eq!([close(scale_y, -1.0)], [true], "scale y {scale_y}");
    assert_draws(&core, child, product(&[turned_mirror, turned]));
    Ok(())
}

#[test]
fn a_second_mirror_on_the_child_takes_the_mirror_off() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    let parent = node(&mut core, None, MIRRORED_X)?;
    let child = node(&mut core, Some(parent), STRAIGHT)?;
    core.update_transforms();
    assert_eq!(core.get_entity_world_scale_y(child), -1.0);

    core.set_entity_local_scale(child, 1.0, -1.0);
    core.update_transforms();
    assert_eq!(core.get_entity_world_scale_y(child), 1.0);
    assert_draws(
        &core,
        child,
        product(&[MIRRORED_X, [10.0, 0.0, 0.0, 1.0, -1.0]]),
    );
    Ok(())
}

#[test]
fn a_zero_axis_after_a_mirror_gives_no_nan_and_no_sign() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    let parent = node(&mut core, None, MIRRORED_X)?;
    let child = node(&mut core, Some(parent), STRAIGHT)?;
    core.update_transforms();
    assert_eq!(core.get_entity_world_scale_y(child), -1.0);

    // The parent scale, then the child scale: one of them has a zero axis.
    let flat_parent = [
        [(0.0, 1.0), (1.0, 1.0)],
        [(-1.0, 0.0), (1.0, 1.0)],
        [(0.0, -1.0), (1.0, 1.0)],
    ];
    let flat_child = [
        [(-1.0, 1.0), (0.0, 1.0)],
        [(-1.0, 1.0), (1.0, 0.0)],
        [(1.0, 1.0), (0.0, -1.0)],
        [(1.0, 1.0), (-1.0, 0.0)],
    ];
    for [on_parent, on_child] in flat_parent.into_iter().chain(flat_child) {
        core.set_entity_local_scale(parent, on_parent.0, on_parent.1);
        core.set_entity_local_scale(child, on_child.0, on_child.1);
        core.update_transforms();
        let pose = world(&core, child);
        let [.., scale_y] = pose;
        let finite = pose.iter().all(|value| value.is_finite());
        assert_eq!(
            [finite, scale_y.is_sign_positive()],
            [true, true],
            "parent {on_parent:?}, child {on_child:?}: {pose:?}"
        );
    }
    Ok(())
}

#[test]
fn a_removed_or_detached_mirror_reads_a_positive_scale_again() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    let parent = node(&mut core, None, MIRRORED_X)?;
    let child = node(&mut core, Some(parent), STRAIGHT)?;
    core.update_transforms();
    assert_eq!(core.get_entity_world_scale_y(child), -1.0);

    core.set_entity_local_scale(parent, 1.0, 1.0);
    core.update_transforms();
    assert_eq!(world(&core, child), [10.0, 0.0, 0.0, 1.0, 1.0]);

    core.set_entity_local_scale(parent, -1.0, 1.0);
    core.update_transforms();
    assert_eq!(core.get_entity_world_scale_y(child), -1.0);
    let rotation = core.get_entity_world_rotation(child);

    core.set_entity_parent(child, u32::MAX, true)?;
    core.update_transforms();
    assert_eq!(world(&core, child), [-10.0, 0.0, rotation, 1.0, 1.0]);
    Ok(())
}

#[test]
fn a_grandchild_of_a_mirrored_parent_reads_the_mirror() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    let parent = node(&mut core, None, MIRRORED_X)?;
    let child = node(&mut core, Some(parent), STRAIGHT)?;
    let grandchild = node(&mut core, Some(child), STRAIGHT)?;
    core.update_transforms();
    assert_eq!(core.get_entity_world_scale_y(grandchild), -1.0);
    assert_draws(
        &core,
        grandchild,
        product(&[MIRRORED_X, STRAIGHT, STRAIGHT]),
    );
    Ok(())
}

/// The body of `pub fn <name>(` in `text`, or why it cannot be read.
fn export_body(text: &str, name: &str) -> Result<String, String> {
    let head = format!("pub fn {name}(");
    let mut starts = text.match_indices(&head).map(|(at, _)| at);
    let (Some(at), None) = (starts.next(), starts.next()) else {
        return Err(format!("`{head}` is not found exactly once in the source"));
    };
    let rest = &text[at..];
    let open = rest.find('{').ok_or(format!("`{head}` has no body"))?;
    let mut depth = 0usize;
    for (offset, c) in rest[open..].char_indices() {
        match c {
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return Ok(rest[open..open + offset + 1].to_string());
                }
            }
            _ => {}
        }
    }
    Err(format!("`{head}` is not closed"))
}

#[test]
fn the_sixteen_transform_exports_only_delegate_to_the_core() -> Result<(), String> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("src/bindings/transform2d.rs");
    let text = fs::read_to_string(&path).map_err(|err| format!("{}: {err}", path.display()))?;
    let mut failures = Vec::new();
    for name in [
        "add_entity_transform",
        "set_entity_parent",
        "translate_entity",
        "set_entity_local_position",
        "set_entity_local_rotation",
        "set_entity_local_scale",
        "get_entity_local_x",
        "get_entity_local_y",
        "get_entity_world_x",
        "get_entity_world_y",
        "get_entity_world_rotation",
        "get_entity_world_scale_x",
        "get_entity_world_scale_y",
        "get_entity_local_rotation",
        "has_entity_parent",
        "has_entity_transform",
        "update_transforms",
        "mark_entity_teleport",
    ] {
        let body = match export_body(&text, name) {
            Ok(body) => body,
            Err(err) => {
                failures.push(err);
                continue;
            }
        };
        // rustfmt may split `self.core.x(` over lines.
        let squeezed: String = body.split_whitespace().collect();
        let call = format!("self.core.{name}(");
        if !squeezed.contains(&call) {
            failures.push(format!("Engine::{name} does not call `{call}`"));
        }
        for banned in ["self.transform", "self.entity_manager", "core.transform"] {
            if squeezed.contains(banned) {
                failures.push(format!("Engine::{name} still holds `{banned}`"));
            }
        }
        for word in body.split(|c: char| !(c.is_alphanumeric() || c == '_')) {
            if matches!(word, "if" | "for" | "match" | "while" | "loop") {
                failures.push(format!("Engine::{name} still holds `{word}`"));
            }
        }
    }
    assert_eq!(failures, Vec::<String>::new());
    Ok(())
}

const SLOT_BYTES: usize = 32;
const FLAG_HAS_TRANSFORM: u32 = 0b001;
const FLAG_TELEPORT: u32 = 0b100;

/// The first `len` bytes of history buffer `buffer`.
fn history_bytes(core: &EngineCore, buffer: u32, len: usize) -> Vec<u8> {
    let base = core.transform_history_ptr(buffer);
    assert_ne!(base, 0, "history buffer {buffer} is allocated");
    let mut out = vec![0u8; len];
    // SAFETY: `base` is the start of a history buffer of `max_entities * 32` bytes owned by
    // `core`, and every caller asks for at most that many bytes.
    unsafe {
        std::ptr::copy_nonoverlapping(base as *const u8, out.as_mut_ptr(), len);
    }
    out
}

/// Slot `index` of history buffer `buffer`.
fn history_slot(core: &EngineCore, buffer: u32, index: usize) -> Vec<u8> {
    let bytes = history_bytes(core, buffer, (index + 1) * SLOT_BYTES);
    bytes.get(index * SLOT_BYTES..).unwrap_or_default().to_vec()
}

fn slot_f32(slot: &[u8], offset: usize) -> f32 {
    let mut buf = [0u8; 4];
    buf.copy_from_slice(slot.get(offset..offset + 4).unwrap_or_default());
    f32::from_le_bytes(buf)
}

fn slot_flags(slot: &[u8]) -> u32 {
    let mut buf = [0u8; 4];
    buf.copy_from_slice(slot.get(20..24).unwrap_or_default());
    u32::from_le_bytes(buf)
}

#[test]
fn core_history_commits_alternate_and_clear_the_teleport_bit() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    let index = spawn_at(&mut core, 7.0, 0.0, 0.0)?;
    core.update_transforms();
    assert_eq!(core.transform_history_commit(), Ok(0));
    let first = history_slot(&core, 0, index as usize);
    assert_eq!(slot_f32(&first, 0), 7.0);
    assert_eq!(slot_flags(&first), FLAG_HAS_TRANSFORM | FLAG_TELEPORT);

    assert_eq!(core.transform_history_commit(), Ok(1));
    let second = history_slot(&core, 1, index as usize);
    assert_eq!(slot_f32(&second, 0), 7.0);
    assert_eq!(slot_flags(&second), FLAG_HAS_TRANSFORM);

    assert_eq!(core.transform_history_commit(), Ok(0));
    assert_eq!(
        slot_flags(&history_slot(&core, 0, index as usize)),
        FLAG_HAS_TRANSFORM
    );

    core.mark_entity_teleport(index);
    assert_eq!(core.transform_history_commit(), Ok(1));
    assert_eq!(
        slot_flags(&history_slot(&core, 1, index as usize)),
        FLAG_HAS_TRANSFORM | FLAG_TELEPORT
    );
    assert_eq!(core.transform_history_commit(), Ok(0));
    assert_eq!(
        slot_flags(&history_slot(&core, 0, index as usize)),
        FLAG_HAS_TRANSFORM
    );
    Ok(())
}

#[test]
fn core_history_slot_without_node_or_of_deleted_entity_is_32_zero_bytes() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    let with_node = spawn_at(&mut core, 3.0, 0.0, 0.0)?;
    let without_node = core.create_entity()?.index();
    let deleted = spawn_at(&mut core, 9.0, 0.0, 0.0)?;
    let deleted_generation = core.get_entity_generation(deleted);
    assert_eq!(core.delete_entity(deleted, deleted_generation), Ok(true));
    // Slot 3 never held an entity.
    assert_eq!(core.transform_history_commit(), Ok(0));
    let zero = vec![0u8; SLOT_BYTES];
    assert_eq!(
        slot_flags(&history_slot(&core, 0, with_node as usize)),
        FLAG_HAS_TRANSFORM | FLAG_TELEPORT
    );
    assert_eq!(history_slot(&core, 0, without_node as usize), zero);
    assert_eq!(history_slot(&core, 0, deleted as usize), zero);
    assert_eq!(history_slot(&core, 0, 3), zero);

    // A core with zero transforms: both buffers are 4 zero slots.
    let mut empty = EngineCore::new(2)?;
    assert_eq!(empty.transform_history_commit(), Ok(0));
    assert_eq!(history_bytes(&empty, 0, 2 * SLOT_BYTES), vec![0u8; 64]);
    assert_eq!(empty.transform_history_commit(), Ok(1));
    assert_eq!(history_bytes(&empty, 1, 2 * SLOT_BYTES), vec![0u8; 64]);
    Ok(())
}

#[test]
fn core_history_ptr_is_zero_before_commit_and_for_buffer_2() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    for buffer in [0, 1, 2, u32::MAX] {
        assert_eq!(core.transform_history_ptr(buffer), 0);
    }
    assert_eq!(core.transform_history_commit(), Ok(0));
    let (first, second) = (core.transform_history_ptr(0), core.transform_history_ptr(1));
    assert_ne!(first, 0);
    assert_ne!(second, 0);
    assert_ne!(first, second);
    assert_eq!(core.transform_history_ptr(2), 0);
    assert_eq!(core.transform_history_ptr(u32::MAX), 0);
    // The buffers are not reallocated by later commits.
    assert_eq!(core.transform_history_commit(), Ok(1));
    assert_eq!(core.transform_history_commit(), Ok(0));
    assert_eq!(core.transform_history_ptr(0), first);
    assert_eq!(core.transform_history_ptr(1), second);
    Ok(())
}

#[test]
fn two_cores_own_separate_history_buffers() -> Result<(), CoreError> {
    let mut a = EngineCore::new(4)?;
    let mut b = EngineCore::new(4)?;
    let index_a = spawn_at(&mut a, 1.0, 0.0, 0.0)?;
    let index_b = spawn_at(&mut b, 2.0, 0.0, 0.0)?;
    assert_eq!(a.transform_history_commit(), Ok(0));
    assert_eq!(b.transform_history_commit(), Ok(0));
    for buffer in [0, 1] {
        assert_ne!(
            a.transform_history_ptr(buffer),
            b.transform_history_ptr(buffer)
        );
    }
    assert_eq!(slot_f32(&history_slot(&a, 0, index_a as usize), 0), 1.0);
    assert_eq!(slot_f32(&history_slot(&b, 0, index_b as usize), 0), 2.0);
    // A commit on `a` leaves the buffers of `b` as they were.
    a.set_entity_local_position(index_a, 5.0, 0.0);
    a.update_transforms();
    assert_eq!(a.transform_history_commit(), Ok(1));
    assert_eq!(slot_f32(&history_slot(&b, 0, index_b as usize), 0), 2.0);
    Ok(())
}

#[test]
fn core_history_writes_last_index_and_refuses_max_entities_index() -> Result<(), CoreError> {
    let mut core = EngineCore::new(3)?;
    for _ in 0..3 {
        core.create_entity()?;
    }
    core.add_entity_transform(2, 4.0, 5.0, 0.0, 1.0, 1.0)?;
    assert_eq!(
        core.add_entity_transform(3, 1.0, 1.0, 0.0, 1.0, 1.0),
        Err(CoreError::EntityNotAlive { index: 3 })
    );
    assert_eq!(core.transform_history_commit(), Ok(0));
    // Exactly `max_entities * 32` bytes: nothing is read past the buffer.
    let all = history_bytes(&core, 0, 3 * SLOT_BYTES);
    let last = all.get(2 * SLOT_BYTES..).unwrap_or_default();
    assert_eq!(last.len(), SLOT_BYTES);
    assert_eq!(slot_f32(last, 0), 4.0);
    assert_eq!(slot_f32(last, 4), 5.0);
    assert_eq!(slot_flags(last), FLAG_HAS_TRANSFORM | FLAG_TELEPORT);
    assert_eq!(
        all.get(..2 * SLOT_BYTES).unwrap_or_default(),
        vec![0u8; 2 * SLOT_BYTES]
    );
    Ok(())
}

#[test]
fn the_two_history_exports_only_delegate_to_the_core() -> Result<(), String> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("src/bindings/transform2d.rs");
    let text = fs::read_to_string(&path).map_err(|err| format!("{}: {err}", path.display()))?;
    let mut failures = Vec::new();
    for name in ["transform_history_commit", "transform_history_ptr"] {
        let body = match export_body(&text, name) {
            Ok(body) => body,
            Err(err) => {
                failures.push(err);
                continue;
            }
        };
        // rustfmt may split `self.core.x(` over lines.
        let squeezed: String = body.split_whitespace().collect();
        let call = format!("self.core.{name}(");
        if !squeezed.contains(&call) {
            failures.push(format!("Engine::{name} does not call `{call}`"));
        }
        for banned in [
            "transform_history.",
            "transform_system",
            "entity_manager",
            "self.transform",
        ] {
            if squeezed.contains(banned) {
                failures.push(format!("Engine::{name} still holds `{banned}`"));
            }
        }
        for word in body.split(|c: char| !(c.is_alphanumeric() || c == '_')) {
            if matches!(word, "if" | "for" | "match" | "while" | "loop") {
                failures.push(format!("Engine::{name} still holds `{word}`"));
            }
        }
    }
    assert_eq!(failures, Vec::<String>::new());
    Ok(())
}
