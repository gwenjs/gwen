use super::ChunkStore;
use crate::ecs::error::CoreError;

fn open() -> Result<ChunkStore, CoreError> {
    ChunkStore::new(8)
}

fn kind(store: &mut ChunkStore) -> Result<u32, CoreError> {
    store.register(&[0])
}

fn chunk_at(store: &ChunkStore, index: u32) -> u32 {
    match store.location(index) {
        Some(loc) => loc.chunk,
        None => u32::MAX,
    }
}

fn row_at(store: &ChunkStore, index: u32) -> u16 {
    match store.location(index) {
        Some(loc) => loc.row,
        None => u16::MAX,
    }
}

fn site(site: u32) -> CoreError {
    CoreError::StorageInconsistent { site }
}

#[test]
fn site_1_slot_names_a_chunk_that_is_not_live() -> Result<(), CoreError> {
    let mut store = open()?;
    let kind = kind(&mut store)?;
    assert_eq!(store.add(0, 0, kind, &[1, 2, 3, 4]), Ok(true));
    let chunk = chunk_at(&store, 0);
    assert_eq!(
        u8::from(store.corrupt_slot_chunk_for_test(0, chunk.wrapping_add(9))),
        1
    );
    assert_eq!(store.remove(0, 0, kind), Err(site(1)));
    Ok(())
}

#[test]
fn site_2_dormancy_read_chunk_is_not_live() -> Result<(), CoreError> {
    let mut store = open()?;
    let kind = kind(&mut store)?;
    assert_eq!(store.add(0, 0, kind, &[1, 2, 3, 4]), Ok(true));
    let chunk = chunk_at(&store, 0);
    assert_eq!(
        u8::from(store.corrupt_slot_chunk_for_test(0, chunk.wrapping_add(9))),
        1
    );
    assert_eq!(store.is_dormant(0, 0), Err(site(2)));
    Ok(())
}

#[test]
fn site_3_dormancy_read_row_past_len() -> Result<(), CoreError> {
    let mut store = open()?;
    let kind = kind(&mut store)?;
    assert_eq!(store.add(0, 0, kind, &[1, 2, 3, 4]), Ok(true));
    assert_eq!(u8::from(store.corrupt_slot_row_for_test(0, 4_000)), 1);
    assert_eq!(store.is_dormant(0, 0), Err(site(3)));
    Ok(())
}

#[test]
fn site_4_dormancy_read_awake_past_len() -> Result<(), CoreError> {
    let mut store = open()?;
    let kind = kind(&mut store)?;
    assert_eq!(store.add(0, 0, kind, &[1, 2, 3, 4]), Ok(true));
    let chunk = chunk_at(&store, 0);
    let len = store.chunk_len(chunk).unwrap_or(0);
    assert_eq!(
        u8::from(store.corrupt_awake_for_test(chunk, len.saturating_add(1))),
        1
    );
    assert_eq!(store.is_dormant(0, 0), Err(site(4)));
    Ok(())
}

#[test]
fn site_5_has_chunk_is_not_live() -> Result<(), CoreError> {
    let mut store = open()?;
    let kind = kind(&mut store)?;
    assert_eq!(store.add(0, 0, kind, &[1, 2, 3, 4]), Ok(true));
    let chunk = chunk_at(&store, 0);
    assert_eq!(
        u8::from(store.corrupt_slot_chunk_for_test(0, chunk.wrapping_add(9))),
        1
    );
    assert_eq!(store.has(0, 0, kind), Err(site(5)));
    Ok(())
}

#[test]
fn site_6_has_row_past_len() -> Result<(), CoreError> {
    let mut store = open()?;
    let kind = kind(&mut store)?;
    assert_eq!(store.add(0, 0, kind, &[1, 2, 3, 4]), Ok(true));
    assert_eq!(u8::from(store.corrupt_slot_row_for_test(0, 4_000)), 1);
    assert_eq!(store.has(0, 0, kind), Err(site(6)));
    Ok(())
}

#[test]
fn site_7_has_awake_past_len() -> Result<(), CoreError> {
    let mut store = open()?;
    let kind = kind(&mut store)?;
    assert_eq!(store.add(0, 0, kind, &[1, 2, 3, 4]), Ok(true));
    let chunk = chunk_at(&store, 0);
    let len = store.chunk_len(chunk).unwrap_or(0);
    assert_eq!(
        u8::from(store.corrupt_awake_for_test(chunk, len.saturating_add(1))),
        1
    );
    assert_eq!(store.has(0, 0, kind), Err(site(7)));
    Ok(())
}

#[test]
fn site_8_copy_chunk_is_not_live() -> Result<(), CoreError> {
    let mut store = open()?;
    let kind = kind(&mut store)?;
    assert_eq!(store.add(0, 0, kind, &[1, 2, 3, 4]), Ok(true));
    let chunk = chunk_at(&store, 0);
    assert_eq!(
        u8::from(store.corrupt_slot_chunk_for_test(0, chunk.wrapping_add(9))),
        1
    );
    let mut out = [0u8; 4];
    assert_eq!(store.copy_row(0, 0, kind, &mut out), Err(site(8)));
    Ok(())
}

#[test]
fn site_9_copy_row_past_len() -> Result<(), CoreError> {
    let mut store = open()?;
    let kind = kind(&mut store)?;
    assert_eq!(store.add(0, 0, kind, &[1, 2, 3, 4]), Ok(true));
    assert_eq!(u8::from(store.corrupt_slot_row_for_test(0, 4_000)), 1);
    let mut out = [0u8; 4];
    assert_eq!(store.copy_row(0, 0, kind, &mut out), Err(site(9)));
    Ok(())
}

#[test]
fn site_10_copy_awake_past_len() -> Result<(), CoreError> {
    let mut store = open()?;
    let kind = kind(&mut store)?;
    assert_eq!(store.add(0, 0, kind, &[1, 2, 3, 4]), Ok(true));
    let chunk = chunk_at(&store, 0);
    let len = store.chunk_len(chunk).unwrap_or(0);
    assert_eq!(
        u8::from(store.corrupt_awake_for_test(chunk, len.saturating_add(1))),
        1
    );
    let mut out = [0u8; 4];
    assert_eq!(store.copy_row(0, 0, kind, &mut out), Err(site(10)));
    Ok(())
}

#[test]
fn site_11_copy_lane_cell_is_absent() -> Result<(), CoreError> {
    let mut store = open()?;
    let kind = kind(&mut store)?;
    assert_eq!(store.add(0, 0, kind, &[1, 2, 3, 4]), Ok(true));
    assert_eq!(
        u8::from(store.corrupt_clear_lanes_for_test(chunk_at(&store, 0))),
        1
    );
    let mut out = [0u8; 4];
    assert_eq!(store.copy_row(0, 0, kind, &mut out), Err(site(11)));
    Ok(())
}

#[test]
fn site_12_archetype_read_chunk_is_not_live() -> Result<(), CoreError> {
    let mut store = open()?;
    let kind = kind(&mut store)?;
    assert_eq!(store.add(0, 0, kind, &[1, 2, 3, 4]), Ok(true));
    let chunk = chunk_at(&store, 0);
    assert_eq!(
        u8::from(store.corrupt_slot_chunk_for_test(0, chunk.wrapping_add(9))),
        1
    );
    assert_eq!(store.entity_archetype(0), Err(site(12)));
    Ok(())
}

#[test]
fn site_13_delete_row_cannot_be_filled() -> Result<(), CoreError> {
    let mut store = open()?;
    let kind = kind(&mut store)?;
    assert_eq!(store.add(0, 0, kind, &[1, 2, 3, 4]), Ok(true));
    assert_eq!(u8::from(store.corrupt_slot_row_for_test(0, 4_000)), 1);
    assert_eq!(store.delete_entity(0, 0), Err(site(13)));
    Ok(())
}

#[test]
fn site_14_remove_last_row_cannot_be_filled() -> Result<(), CoreError> {
    let mut store = open()?;
    let kind = kind(&mut store)?;
    assert_eq!(store.add(0, 0, kind, &[1, 2, 3, 4]), Ok(true));
    assert_eq!(u8::from(store.corrupt_slot_row_for_test(0, 4_000)), 1);
    assert_eq!(store.remove(0, 0, kind), Err(site(14)));
    Ok(())
}

#[test]
fn site_15_live_row_past_len_on_remove() -> Result<(), CoreError> {
    let mut store = open()?;
    let first = kind(&mut store)?;
    let second = kind(&mut store)?;
    assert_eq!(store.add(0, 0, first, &[1, 2, 3, 4]), Ok(true));
    assert_eq!(store.add(0, 0, second, &[5, 6, 7, 8]), Ok(true));
    assert_eq!(u8::from(store.corrupt_slot_row_for_test(0, 4_000)), 1);
    assert_eq!(store.remove(0, 0, first), Err(site(15)));
    Ok(())
}

#[test]
fn site_16_live_row_awake_past_len_on_remove() -> Result<(), CoreError> {
    let mut store = open()?;
    let first = kind(&mut store)?;
    let second = kind(&mut store)?;
    assert_eq!(store.add(0, 0, first, &[1, 2, 3, 4]), Ok(true));
    assert_eq!(store.add(0, 0, second, &[5, 6, 7, 8]), Ok(true));
    let chunk = chunk_at(&store, 0);
    let len = store.chunk_len(chunk).unwrap_or(0);
    assert_eq!(
        u8::from(store.corrupt_awake_for_test(chunk, len.saturating_add(1))),
        1
    );
    assert_eq!(store.remove(0, 0, first), Err(site(16)));
    Ok(())
}

#[test]
fn site_17_add_archetype_record_is_absent() -> Result<(), CoreError> {
    let mut store = open()?;
    let first = kind(&mut store)?;
    let second = kind(&mut store)?;
    assert_eq!(store.add(0, 0, first, &[1, 2, 3, 4]), Ok(true));
    assert_eq!(
        u8::from(store.corrupt_chunk_archetype_for_test(chunk_at(&store, 0), 999)),
        1
    );
    assert_eq!(store.add(0, 0, second, &[5, 6, 7, 8]), Err(site(17)));
    Ok(())
}

#[test]
fn site_18_in_place_write_lane_is_absent() -> Result<(), CoreError> {
    let mut store = open()?;
    let kind = kind(&mut store)?;
    assert_eq!(store.add(0, 0, kind, &[1, 2, 3, 4]), Ok(true));
    assert_eq!(
        u8::from(store.corrupt_clear_lanes_for_test(chunk_at(&store, 0))),
        1
    );
    assert_eq!(store.add(0, 0, kind, &[9, 9, 9, 9]), Err(site(18)));
    Ok(())
}

#[test]
fn site_19_set_dormant_row_past_len() -> Result<(), CoreError> {
    let mut store = open()?;
    let kind = kind(&mut store)?;
    assert_eq!(store.add(0, 0, kind, &[1, 2, 3, 4]), Ok(true));
    assert_eq!(u8::from(store.corrupt_slot_row_for_test(0, 4_000)), 1);
    assert_eq!(store.set_dormant(0, 0, true), Err(site(19)));
    Ok(())
}

#[test]
fn site_20_set_dormant_awake_past_len() -> Result<(), CoreError> {
    let mut store = open()?;
    let kind = kind(&mut store)?;
    assert_eq!(store.add(0, 0, kind, &[1, 2, 3, 4]), Ok(true));
    let chunk = chunk_at(&store, 0);
    let len = store.chunk_len(chunk).unwrap_or(0);
    assert_eq!(
        u8::from(store.corrupt_awake_for_test(chunk, len.saturating_add(1))),
        1
    );
    assert_eq!(store.set_dormant(0, 0, true), Err(site(20)));
    Ok(())
}

#[test]
fn site_21_set_dormant_sleep_entity_has_no_slot() -> Result<(), CoreError> {
    let mut store = open()?;
    let kind = kind(&mut store)?;
    assert_eq!(store.add(0, 0, kind, &[1, 2, 3, 4]), Ok(true));
    assert_eq!(store.add(1, 0, kind, &[1, 2, 3, 4]), Ok(true));
    assert_eq!(
        u8::from(store.corrupt_row_entity_for_test(
            chunk_at(&store, 0),
            row_at(&store, 0),
            u32::MAX
        )),
        1
    );
    assert_eq!(store.set_dormant(0, 0, true), Err(site(21)));
    Ok(())
}

#[test]
fn site_21_set_dormant_wake_entity_has_no_slot() -> Result<(), CoreError> {
    let mut store = open()?;
    let kind = kind(&mut store)?;
    assert_eq!(store.add(0, 0, kind, &[1, 2, 3, 4]), Ok(true));
    assert_eq!(store.add(1, 0, kind, &[1, 2, 3, 4]), Ok(true));
    assert_eq!(store.add(2, 0, kind, &[1, 2, 3, 4]), Ok(true));
    assert_eq!(store.set_dormant(0, 0, true), Ok(true));
    assert_eq!(store.set_dormant(2, 0, true), Ok(true));
    assert_eq!(
        u8::from(store.corrupt_row_entity_for_test(
            chunk_at(&store, 0),
            row_at(&store, 0),
            u32::MAX
        )),
        1
    );
    assert_eq!(store.set_dormant(0, 0, false), Err(site(21)));
    Ok(())
}

#[test]
fn site_22_listed_chunk_is_not_live() -> Result<(), CoreError> {
    let mut store = open()?;
    let kind = kind(&mut store)?;
    assert_eq!(store.add(0, 0, kind, &[1, 2, 3, 4]), Ok(true));
    assert_eq!(
        u8::from(store.corrupt_drop_chunk_for_test(chunk_at(&store, 0))),
        1
    );
    assert_eq!(store.count_awake(&[kind]), Err(site(22)));
    Ok(())
}

#[test]
fn site_23_listed_chunk_awake_past_len() -> Result<(), CoreError> {
    let mut store = open()?;
    let kind = kind(&mut store)?;
    assert_eq!(store.add(0, 0, kind, &[1, 2, 3, 4]), Ok(true));
    let chunk = chunk_at(&store, 0);
    let len = store.chunk_len(chunk).unwrap_or(0);
    assert_eq!(
        u8::from(store.corrupt_awake_for_test(chunk, len.saturating_add(1))),
        1
    );
    assert_eq!(store.count_awake(&[kind]), Err(site(23)));
    Ok(())
}

#[test]
fn dead_entity_stays_false() -> Result<(), CoreError> {
    let mut store = open()?;
    let kind = kind(&mut store)?;
    assert_eq!(store.remove(0, 1, kind), Ok(false));
    assert_eq!(store.is_dormant(0, 1), Ok(None));
    assert_eq!(store.has(0, 1, kind), Ok(false));
    assert_eq!(store.delete_entity(0, 1), Ok(false));
    Ok(())
}
