//! The bulk read and write logic lives on `EngineCore`; these tests call it without `Engine`.

use gwen_core::bindings::Engine;
use gwen_core::bulk_ops::fill_and_read_bulk;
use gwen_core::ecs::entity::EntityId;
use gwen_core::engine::EngineCore;
use gwen_core::CoreError;

/// A core with one registered 4-byte component and `count` live entities (slots `0..count`, generation 0).
fn core_with_rows(count: u32) -> Result<(EngineCore, u32), CoreError> {
    let mut core = EngineCore::new(8)?;
    let type_id = core.register_component(&[0])?;
    for expected in 0..count {
        let id = core.create_entity()?;
        assert_eq!(id, EntityId::from_parts(expected, 0));
    }
    Ok((core, type_id))
}

#[test]
fn get_components_bulk_rejects_short_gens_and_writes_nothing() -> Result<(), CoreError> {
    let (mut core, t) = core_with_rows(2)?;
    assert_eq!(
        core.set_components_bulk(&[0, 1], &[0, 0], t, &[1, 1, 1, 1, 2, 2, 2, 2]),
        Ok(())
    );
    let mut out = [0xAAu8; 8];
    assert_eq!(
        core.get_components_bulk(&[0, 1], &[0], t, &mut out),
        Err(CoreError::BufferLengthMismatch {
            buffer: "gens",
            expected: 2,
            actual: 1
        })
    );
    // Not one byte of the output buffer was touched.
    assert_eq!(out, [0xAA; 8]);
    Ok(())
}

#[test]
fn set_components_bulk_rejects_short_gens_and_changes_no_row() -> Result<(), CoreError> {
    let (mut core, t) = core_with_rows(2)?;
    assert_eq!(core.add_component(0, 0, t, &[5, 5, 5, 5]), Ok(true));
    assert_eq!(
        core.set_components_bulk(&[0, 1], &[0], t, &[9, 9, 9, 9, 8, 8, 8, 8]),
        Err(CoreError::BufferLengthMismatch {
            buffer: "gens",
            expected: 2,
            actual: 1
        })
    );
    assert_eq!(core.get_component_raw(0, 0, t), Ok(vec![5, 5, 5, 5]));
    // The second entity never got a row.
    assert_eq!(core.has_component(1, 0, t), Ok(false));
    Ok(())
}

#[test]
fn set_components_bulk_unregistered_type_is_layout_invalid_reason_3() -> Result<(), CoreError> {
    let (mut core, t) = core_with_rows(1)?;
    let unknown = t + 1;
    assert_eq!(
        core.set_components_bulk(&[0], &[0], unknown, &[1, 2, 3, 4]),
        Err(CoreError::ComponentLayoutInvalid {
            type_id: unknown,
            reason: 3
        })
    );
    assert_eq!(core.has_component(0, 0, t), Ok(false));
    Ok(())
}

#[test]
fn set_components_bulk_rejects_wrong_data_length_and_changes_no_row() -> Result<(), CoreError> {
    let (mut core, t) = core_with_rows(2)?;
    assert_eq!(core.add_component(0, 0, t, &[5, 5, 5, 5]), Ok(true));
    // Two rows need 8 bytes. Seven and nine are both refused.
    assert_eq!(
        core.set_components_bulk(&[0, 1], &[0, 0], t, &[9; 7]),
        Err(CoreError::BufferLengthMismatch {
            buffer: "data",
            expected: 8,
            actual: 7
        })
    );
    assert_eq!(
        core.set_components_bulk(&[0, 1], &[0, 0], t, &[9; 9]),
        Err(CoreError::BufferLengthMismatch {
            buffer: "data",
            expected: 8,
            actual: 9
        })
    );
    assert_eq!(core.get_component_raw(0, 0, t), Ok(vec![5, 5, 5, 5]));
    assert_eq!(core.has_component(1, 0, t), Ok(false));
    Ok(())
}

#[test]
fn bulk_with_empty_slices_gives_zero_and_ok() -> Result<(), CoreError> {
    let (mut core, t) = core_with_rows(1)?;
    assert_eq!(core.add_component(0, 0, t, &[5, 5, 5, 5]), Ok(true));
    let mut out = [0xAAu8; 4];
    assert_eq!(core.get_components_bulk(&[], &[], t, &mut out), Ok(0));
    assert_eq!(out, [0xAA; 4]);
    assert_eq!(core.set_components_bulk(&[], &[], t, &[]), Ok(()));
    assert_eq!(core.get_component_raw(0, 0, t), Ok(vec![5, 5, 5, 5]));
    Ok(())
}

#[test]
fn get_components_bulk_stops_at_a_short_output_buffer() -> Result<(), CoreError> {
    let (mut core, t) = core_with_rows(3)?;
    let rows = [1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3];
    assert_eq!(
        core.set_components_bulk(&[0, 1, 2], &[0, 0, 0], t, &rows),
        Ok(())
    );
    // Ten bytes hold two whole rows of four. The third row would pass the end.
    let mut out = [0xAAu8; 10];
    assert_eq!(
        core.get_components_bulk(&[0, 1, 2], &[0, 0, 0], t, &mut out),
        Ok(8)
    );
    assert_eq!(out, [1, 1, 1, 1, 2, 2, 2, 2, 0xAA, 0xAA]);
    // An output buffer of exactly three rows reads all of them.
    let mut full = [0u8; 12];
    assert_eq!(
        core.get_components_bulk(&[0, 1, 2], &[0, 0, 0], t, &mut full),
        Ok(12)
    );
    assert_eq!(full, rows);
    Ok(())
}

#[test]
fn bulk_skips_a_dead_slot_on_read_and_on_write() -> Result<(), CoreError> {
    let (mut core, t) = core_with_rows(3)?;
    let rows = [1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3];
    assert_eq!(
        core.set_components_bulk(&[0, 1, 2], &[0, 0, 0], t, &rows),
        Ok(())
    );
    assert_eq!(core.delete_entity(1, 0), Ok(true));

    // Read: the dead row stays zero and the next row stays aligned.
    let mut out = [0u8; 12];
    assert_eq!(
        core.get_components_bulk(&[0, 1, 2], &[0, 0, 0], t, &mut out),
        Ok(12)
    );
    assert_eq!(out, [1, 1, 1, 1, 0, 0, 0, 0, 3, 3, 3, 3]);

    // Write: no row is created for the dead slot, the live ones change.
    assert_eq!(
        core.set_components_bulk(
            &[0, 1, 2],
            &[0, 0, 0],
            t,
            &[7, 7, 7, 7, 8, 8, 8, 8, 9, 9, 9, 9]
        ),
        Ok(())
    );
    assert_eq!(core.has_component(1, 0, t), Ok(false));
    assert_eq!(core.get_component_raw(0, 0, t), Ok(vec![7, 7, 7, 7]));
    assert_eq!(core.get_component_raw(2, 0, t), Ok(vec![9, 9, 9, 9]));
    Ok(())
}

#[test]
fn two_cores_keep_their_bulk_rows_apart() -> Result<(), CoreError> {
    let (mut a, ta) = core_with_rows(1)?;
    let (mut b, tb) = core_with_rows(1)?;
    // Same slot, same generation, same type id in both cores.
    assert_eq!(ta, tb);
    assert_eq!(a.set_components_bulk(&[0], &[0], ta, &[1, 1, 1, 1]), Ok(()));
    assert_eq!(b.set_components_bulk(&[0], &[0], tb, &[2, 2, 2, 2]), Ok(()));
    let mut out_a = [0u8; 4];
    let mut out_b = [0u8; 4];
    assert_eq!(a.get_components_bulk(&[0], &[0], ta, &mut out_a), Ok(4));
    assert_eq!(b.get_components_bulk(&[0], &[0], tb, &mut out_b), Ok(4));
    assert_eq!(out_a, [1, 1, 1, 1]);
    assert_eq!(out_b, [2, 2, 2, 2]);
    Ok(())
}

#[test]
fn get_components_bulk_returns_the_rows_just_written() -> Result<(), CoreError> {
    let (mut core, t) = core_with_rows(3)?;
    // The slots are in a different order than the entities were created.
    let rows = [30, 0, 0, 0, 10, 0, 0, 0, 20, 0, 0, 0];
    assert_eq!(
        core.set_components_bulk(&[2, 0, 1], &[0, 0, 0], t, &rows),
        Ok(())
    );
    let mut out = [0u8; 12];
    assert_eq!(
        core.get_components_bulk(&[2, 0, 1], &[0, 0, 0], t, &mut out),
        Ok(12)
    );
    assert_eq!(out, rows);
    // Read in another order: the rows follow `slots`.
    let mut swapped = [0u8; 12];
    assert_eq!(
        core.get_components_bulk(&[0, 1, 2], &[0, 0, 0], t, &mut swapped),
        Ok(12)
    );
    assert_eq!(swapped, [10, 0, 0, 0, 20, 0, 0, 0, 30, 0, 0, 0]);
    Ok(())
}

/// A core with `count` live entities, each holding the 4-byte row `[slot + 1; 4]`.
fn core_with_filled_rows(count: u32) -> Result<(EngineCore, u32), CoreError> {
    let (mut core, t) = core_with_rows(count)?;
    for slot in 0..count {
        let byte = slot as u8 + 1;
        assert_eq!(core.add_component(slot, 0, t, &[byte; 4]), Ok(true));
    }
    Ok((core, t))
}

fn gens_error(expected: u32, actual: u32) -> CoreError {
    CoreError::BufferLengthMismatch {
        buffer: "gens",
        expected,
        actual,
    }
}

#[test]
fn query_read_bulk_rejects_short_gens_and_writes_nothing() -> Result<(), CoreError> {
    let (mut core, t) = core_with_filled_rows(2)?;
    let mut slots = [7u32, 7];
    let mut gens = [7u32];
    let mut buf = [9u8; 8];
    assert_eq!(
        core.query_read_bulk(&[t], t, &mut slots, &mut gens, &mut buf),
        Err(gens_error(2, 1))
    );
    assert_eq!(slots, [7, 7]);
    assert_eq!(gens, [7]);
    assert_eq!(buf, [9; 8]);
    Ok(())
}

#[test]
fn query_read_bulk_rejects_short_gens_with_an_empty_type_list() -> Result<(), CoreError> {
    let (mut core, t) = core_with_filled_rows(2)?;
    let mut slots = [7u32, 7];
    let mut gens = [7u32];
    let mut buf = [9u8; 8];
    assert_eq!(
        core.query_read_bulk(&[], t, &mut slots, &mut gens, &mut buf),
        Err(gens_error(2, 1))
    );
    assert_eq!(buf, [9; 8]);
    Ok(())
}

#[test]
fn query_read_bulk_with_an_empty_type_list_gives_zero_zero() -> Result<(), CoreError> {
    let (mut core, t) = core_with_filled_rows(2)?;
    let mut slots = [7u32, 7];
    let mut gens = [7u32, 7];
    let mut buf = [9u8; 8];
    assert_eq!(
        core.query_read_bulk(&[], t, &mut slots, &mut gens, &mut buf),
        Ok(vec![0, 0])
    );
    assert_eq!(slots, [7, 7]);
    assert_eq!(gens, [7, 7]);
    assert_eq!(buf, [9; 8]);
    Ok(())
}

#[test]
fn query_read_bulk_truncates_at_a_short_slot_pair() -> Result<(), CoreError> {
    let (mut core, t) = core_with_filled_rows(3)?;
    let mut slots = [7u32; 2];
    let mut gens = [7u32; 2];
    let mut buf = [0u8; 12];
    // Three rows match. The pair holds two.
    assert_eq!(
        core.query_read_bulk(&[t], t, &mut slots, &mut gens, &mut buf),
        Ok(vec![2, 8])
    );
    assert_eq!(gens, [0, 0]);
    for i in 0..2 {
        assert_eq!(buf[i * 4..i * 4 + 4], [slots[i] as u8 + 1; 4]);
    }
    assert_eq!(buf[8..], [0; 4]);
    Ok(())
}

#[test]
fn query_read_bulk_stops_at_a_short_output_buffer() -> Result<(), CoreError> {
    let (mut core, t) = core_with_filled_rows(3)?;
    let mut slots = [7u32; 3];
    let mut gens = [7u32; 3];
    // Ten bytes hold two whole rows of four.
    let mut buf = [0xAAu8; 10];
    assert_eq!(
        core.query_read_bulk(&[t], t, &mut slots, &mut gens, &mut buf),
        Ok(vec![3, 8])
    );
    for i in 0..2 {
        assert_eq!(buf[i * 4..i * 4 + 4], [slots[i] as u8 + 1; 4]);
    }
    assert_eq!(buf[8..], [0xAA, 0xAA]);
    Ok(())
}

#[test]
fn query_read_bulk_skips_dormant_and_dead_rows() -> Result<(), CoreError> {
    let (mut core, t) = core_with_filled_rows(3)?;
    assert_eq!(core.set_entity_dormant(1, 0, true), Ok(true));
    assert_eq!(core.delete_entity(2, 0), Ok(true));
    let mut slots = [7u32; 3];
    let mut gens = [7u32; 3];
    let mut buf = [0u8; 12];
    assert_eq!(
        core.query_read_bulk(&[t], t, &mut slots, &mut gens, &mut buf),
        Ok(vec![1, 4])
    );
    assert_eq!((slots[0], gens[0]), (0, 0));
    assert_eq!(buf, [1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0]);
    Ok(())
}

#[test]
fn two_cores_keep_their_query_rows_apart() -> Result<(), CoreError> {
    let (mut a, ta) = core_with_rows(1)?;
    let (mut b, tb) = core_with_rows(1)?;
    assert_eq!(a.add_component(0, 0, ta, &[1; 4]), Ok(true));
    assert_eq!(b.add_component(0, 0, tb, &[2; 4]), Ok(true));
    let (mut sa, mut ga, mut ba) = ([7u32], [7u32], [0u8; 4]);
    let (mut sb, mut gb, mut bb) = ([7u32], [7u32], [0u8; 4]);
    assert_eq!(
        a.query_read_bulk(&[ta], ta, &mut sa, &mut ga, &mut ba),
        Ok(vec![1, 4])
    );
    assert_eq!(
        b.query_read_bulk(&[tb], tb, &mut sb, &mut gb, &mut bb),
        Ok(vec![1, 4])
    );
    assert_eq!(ba, [1; 4]);
    assert_eq!(bb, [2; 4]);
    Ok(())
}

#[test]
fn query_read_bulk_returns_the_rows_query_write_bulk_wrote() -> Result<(), CoreError> {
    let (mut core, t) = core_with_filled_rows(2)?;
    let mut slots = [0u32; 2];
    let mut gens = [0u32; 2];
    let mut buf = [0u8; 8];
    assert_eq!(
        core.query_read_bulk(&[t], t, &mut slots, &mut gens, &mut buf),
        Ok(vec![2, 8])
    );
    let written = [buf[4..8].to_vec(), buf[0..4].to_vec()].concat();
    assert_eq!(core.query_write_bulk(&slots, &gens, t, &written), Ok(()));
    let mut again = [0u8; 8];
    assert_eq!(
        core.query_read_bulk(&[t], t, &mut slots, &mut gens, &mut again),
        Ok(vec![2, 8])
    );
    assert_eq!(again.as_slice(), written.as_slice());
    Ok(())
}

#[test]
fn query_write_bulk_rejects_wrong_data_length_and_changes_no_row() -> Result<(), CoreError> {
    let (mut core, t) = core_with_filled_rows(2)?;
    assert_eq!(
        core.query_write_bulk(&[0, 1], &[0, 0], t, &[9; 7]),
        Err(CoreError::BufferLengthMismatch {
            buffer: "data",
            expected: 8,
            actual: 7
        })
    );
    assert_eq!(core.get_component_raw(0, 0, t), Ok(vec![1; 4]));
    assert_eq!(core.get_component_raw(1, 0, t), Ok(vec![2; 4]));
    Ok(())
}

#[test]
fn fill_and_read_bulk_reads_rows_of_an_engine_core() -> Result<(), CoreError> {
    let (core, t) = core_with_filled_rows(2)?;
    let mut slots = [7u32; 4];
    let mut gens = [7u32; 4];
    let mut buf = [0u8; 8];
    assert_eq!(
        fill_and_read_bulk(&core, &[1, 0], t, &mut slots, &mut gens, &mut buf),
        Ok((2, 8))
    );
    assert_eq!(slots[..2], [1, 0]);
    assert_eq!(gens[..2], [0, 0]);
    assert_eq!(buf, [2, 2, 2, 2, 1, 1, 1, 1]);
    Ok(())
}

#[test]
fn engine_query_write_bulk_forwards_slots_and_gens_in_order() -> Result<(), CoreError> {
    let mut engine = Engine::new(8)?;
    let t = engine.register_component(&[0])?;
    for slot in 0..2 {
        let id = engine.create_entity()?;
        assert_eq!((id.index(), id.generation()), (slot, 0));
        assert_eq!(engine.add_component(slot, 0, t, &[5; 4]), Ok(true));
    }
    // Slot 1 is live at generation 0. Slot 0 is named with a stale generation.
    assert_eq!(
        engine.query_write_bulk(&[1, 0], &[0, 7], t, &[9, 9, 9, 9, 8, 8, 8, 8]),
        Ok(())
    );
    assert_eq!(engine.get_component_raw(1, 0, t), Ok(vec![9; 4]));
    assert_eq!(engine.get_component_raw(0, 0, t), Ok(vec![5; 4]));
    Ok(())
}

/// Bytes of one slot of the transform buffer.
const SLOT: usize = 32;

/// `len` bytes of the shared buffer at `ptr`, copied out.
fn read_bytes(ptr: usize, len: usize) -> Vec<u8> {
    // SAFETY: `ptr` is a live allocation of the core under test, `len` bytes long at least.
    unsafe { std::slice::from_raw_parts(ptr as *const u8, len) }.to_vec()
}

/// Sets every byte of the shared buffer at `ptr` to `byte`.
fn fill_bytes(ptr: usize, len: usize, byte: u8) {
    // SAFETY: `ptr` is a live allocation of the core under test, `len` bytes long at least.
    unsafe { std::slice::from_raw_parts_mut(ptr as *mut u8, len) }.fill(byte);
}

/// The `f32` stored little-endian at `offset` of `bytes`.
fn f32_at(bytes: &[u8], offset: usize) -> f32 {
    f32::from_le_bytes([
        bytes[offset],
        bytes[offset + 1],
        bytes[offset + 2],
        bytes[offset + 3],
    ])
}

/// The five pose floats of slot `slot`: x, y, rotation, scale x, scale y.
fn pose_at(bytes: &[u8], slot: usize) -> [f32; 5] {
    let base = slot * SLOT;
    [0, 4, 8, 12, 16].map(|offset| f32_at(bytes, base + offset))
}

#[test]
fn core_spawn_rejects_odd_positions_and_creates_nothing() -> Result<(), CoreError> {
    let mut core = EngineCore::new(8)?;
    assert_eq!(
        core.bulk_spawn_with_transforms(&[1.0, 2.0, 3.0], &[0.0]),
        Err(CoreError::BufferLengthMismatch {
            buffer: "positions",
            expected: 4,
            actual: 3
        })
    );
    assert_eq!(core.count_entities(), 0);
    Ok(())
}

#[test]
fn core_spawn_rejects_wrong_rotations_length_and_creates_nothing() -> Result<(), CoreError> {
    let mut core = EngineCore::new(8)?;
    let positions = [0.0, 0.0, 1.0, 1.0];
    // Two entities need two rotations: one is short, three are long.
    assert_eq!(
        core.bulk_spawn_with_transforms(&positions, &[0.0]),
        Err(CoreError::BufferLengthMismatch {
            buffer: "rotations",
            expected: 2,
            actual: 1
        })
    );
    assert_eq!(
        core.bulk_spawn_with_transforms(&positions, &[0.0, 0.0, 0.0]),
        Err(CoreError::BufferLengthMismatch {
            buffer: "rotations",
            expected: 2,
            actual: 3
        })
    );
    assert_eq!(core.count_entities(), 0);
    Ok(())
}

#[test]
fn core_spawn_empty_gives_empty_list() -> Result<(), CoreError> {
    let mut core = EngineCore::new(8)?;
    assert_eq!(core.bulk_spawn_with_transforms(&[], &[]), Ok(Vec::new()));
    assert_eq!(core.count_entities(), 0);
    Ok(())
}

#[test]
fn core_spawn_at_capacity_passes_and_one_more_is_limit_reached() -> Result<(), CoreError> {
    // One slot is taken, so three remain: three pass, four are refused.
    let mut fits = EngineCore::new(4)?;
    fits.create_entity()?;
    assert_eq!(
        fits.bulk_spawn_with_transforms(&[0.0; 6], &[0.0; 3]),
        Ok(vec![1, 2, 3])
    );
    assert_eq!(fits.count_entities(), 4);

    let mut over = EngineCore::new(4)?;
    over.create_entity()?;
    assert_eq!(
        over.bulk_spawn_with_transforms(&[0.0; 8], &[0.0; 4]),
        Err(CoreError::EntityLimitReached { max: 4 })
    );
    assert_eq!(over.count_entities(), 1);
    Ok(())
}

#[test]
fn core_spawn_sets_position_rotation_and_unit_scale() -> Result<(), CoreError> {
    let mut core = EngineCore::new(8)?;
    assert_eq!(
        core.bulk_spawn_with_transforms(&[1.5, -2.0, 3.0, 4.0], &[0.5, 0.25]),
        Ok(vec![0, 1])
    );
    let ptr = core.alloc_shared_buffer(2 * SLOT);
    assert_eq!(core.sync_transforms_to_buffer(ptr, 2), Ok(()));
    let bytes = read_bytes(ptr, 2 * SLOT);
    assert_eq!(pose_at(&bytes, 0), [1.5, -2.0, 0.5, 1.0, 1.0]);
    assert_eq!(pose_at(&bytes, 1), [3.0, 4.0, 0.25, 1.0, 1.0]);
    Ok(())
}

#[test]
fn core_bulk_destroy_skips_dead_and_counts_live() -> Result<(), CoreError> {
    let mut core = EngineCore::new(8)?;
    for _ in 0..3 {
        core.create_entity()?;
    }
    assert_eq!(core.delete_entity(1, 0), Ok(true));
    assert_eq!(core.bulk_destroy(&[]), Ok(()));
    assert_eq!(core.count_entities(), 2);
    // Slot 1 is dead, slot 5 never lived, slot 100 is out of bounds: only slot 0 falls.
    assert_eq!(core.bulk_destroy(&[0, 1, 5, 100]), Ok(()));
    assert_eq!(core.count_entities(), 1);
    assert_eq!([core.is_alive(0, 0)], [false]);
    assert_eq!([core.is_alive(2, 0)], [true]);
    Ok(())
}

#[test]
fn core_sync_above_capacity_writes_no_slot() -> Result<(), CoreError> {
    let cap = 4;
    let mut core = EngineCore::new(cap)?;
    assert_eq!(
        core.bulk_spawn_with_transforms(&[7.0, 8.0], &[1.0]),
        Ok(vec![0])
    );
    let len = (cap as usize + 1) * SLOT;
    let ptr = core.alloc_shared_buffer(len);
    assert_ne!(ptr, 0);
    assert_eq!(
        core.sync_transforms_to_buffer(ptr, cap + 1),
        Err(CoreError::InvalidMaxEntities {
            value: cap + 1,
            max: cap
        })
    );
    assert_eq!(read_bytes(ptr, len), vec![0u8; len]);
    Ok(())
}

#[test]
fn core_sync_unknown_ptr_is_invalid_shared_buffer() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    assert_eq!(
        core.bulk_spawn_with_transforms(&[7.0, 8.0], &[1.0]),
        Ok(vec![0])
    );
    assert_eq!(
        core.sync_transforms_to_buffer(0x1000, 1),
        Err(CoreError::InvalidSharedBuffer {
            ptr: 0x1000,
            len: 0
        })
    );
    Ok(())
}

#[test]
fn core_sync_writes_zero_slot_and_world_pose() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    assert_eq!(
        core.bulk_spawn_with_transforms(&[7.0, 8.0], &[1.0]),
        Ok(vec![0])
    );
    // Slot 1 holds an entity with no transform.
    assert_eq!(core.create_entity()?, EntityId::from_parts(1, 0));
    let ptr = core.alloc_shared_buffer(2 * SLOT);
    fill_bytes(ptr, 2 * SLOT, 0xAA);
    assert_eq!(core.sync_transforms_to_buffer(ptr, 2), Ok(()));
    let bytes = read_bytes(ptr, 2 * SLOT);
    assert_eq!(pose_at(&bytes, 0), [7.0, 8.0, 1.0, 1.0, 1.0]);
    // Flag bit 0 set, every other flag bit and the 8 reserved bytes are 0.
    assert_eq!(bytes[20..SLOT], [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    assert_eq!(bytes[SLOT..], [0u8; SLOT]);
    Ok(())
}

#[test]
fn core_sync_after_destroy_returns_zero_slot() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    assert_eq!(
        core.bulk_spawn_with_transforms(&[7.0, 8.0], &[1.0]),
        Ok(vec![0])
    );
    let ptr = core.alloc_shared_buffer(SLOT);
    assert_eq!(core.sync_transforms_to_buffer(ptr, 1), Ok(()));
    assert_eq!(
        pose_at(&read_bytes(ptr, SLOT), 0),
        [7.0, 8.0, 1.0, 1.0, 1.0]
    );
    assert_eq!(core.bulk_destroy(&[0]), Ok(()));
    fill_bytes(ptr, SLOT, 0xAA);
    assert_eq!(core.sync_transforms_to_buffer(ptr, 1), Ok(()));
    assert_eq!(read_bytes(ptr, SLOT), [0u8; SLOT]);
    Ok(())
}

#[test]
fn two_cores_keep_spawned_entities_apart() -> Result<(), CoreError> {
    let mut a = EngineCore::new(4)?;
    let mut b = EngineCore::new(4)?;
    assert_eq!(
        a.bulk_spawn_with_transforms(&[1.0, 2.0], &[0.5]),
        Ok(vec![0])
    );
    assert_eq!(
        b.bulk_spawn_with_transforms(&[9.0, 8.0, 7.0, 6.0], &[0.0, 0.0]),
        Ok(vec![0, 1])
    );
    assert_eq!((a.count_entities(), b.count_entities()), (1, 2));
    // Destroying slot 0 of `b` leaves slot 0 of `a` alone.
    assert_eq!(b.bulk_destroy(&[0]), Ok(()));
    assert_eq!((a.count_entities(), b.count_entities()), (1, 1));
    let ptr = a.alloc_shared_buffer(SLOT);
    assert_eq!(a.sync_transforms_to_buffer(ptr, 1), Ok(()));
    assert_eq!(
        pose_at(&read_bytes(ptr, SLOT), 0),
        [1.0, 2.0, 0.5, 1.0, 1.0]
    );
    Ok(())
}
