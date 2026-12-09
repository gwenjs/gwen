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
