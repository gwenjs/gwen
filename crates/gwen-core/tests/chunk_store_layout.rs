//! Where the chunk store sections live. Source files are read as text.
//!
//! A missing file reads as empty, so an item that is not defined where it should be fails the
//! assertion about that item.

use std::fs;
use std::path::PathBuf;

const LAYOUT_ITEMS: [&str; 2] = ["register", "release"];

const ARCHETYPE_ITEMS: [&str; 15] = [
    "mask_of",
    "find_archetype",
    "reusable_archetype",
    "can_add_archetype",
    "arch_has",
    "create_archetype",
    "lane_range",
    "chunk_ref",
    "chunk_mut",
    "make_chunk",
    "alloc_chunk",
    "retire_archetype",
    "free_chunk",
    "ensure_room",
    "append_chunk_id",
];

const MIGRATE_ITEMS: [&str; 8] = [
    "plan_add",
    "migrate",
    "reserve",
    "finish",
    "assign",
    "note",
    "clear_loc",
    "insert_sorted",
];

const QUERY_ITEMS: [&str; 7] = [
    "register_query",
    "release_query",
    "query_table",
    "query_chunks",
    "fill_query",
    "rebuild_query",
    "arch_has_types",
];

const ROW_ITEMS: [&str; 7] = [
    "copy_intersection",
    "copy_type",
    "write_type",
    "read_cell",
    "write_cell",
    "swap_rows",
    "move_row",
];

const COMPACT_ITEMS: [&str; 7] = [
    "can_fill",
    "type_fits",
    "last_live",
    "keeps_another_empty",
    "last_row",
    "pop_last",
    "repair",
];

const ACCESS_ITEMS: [&str; 22] = [
    "generation",
    "is_dormant",
    "copy_row",
    "location",
    "chunk_awake",
    "chunk_len",
    "chunk_entity",
    "chunk_slot_count",
    "lane_ptr",
    "entity_index_ptr",
    "archetype_count",
    "layout_count",
    "slot_generation",
    "entity_archetype",
    "archetype_chunk_count",
    "layout",
    "live_layout",
    "entity_generation_ptr",
    "has",
    "count_awake",
    "listed_awake",
    "write_awake",
];

const ENTITY_ITEMS: [&str; 6] = [
    "add",
    "remove",
    "delete_entity",
    "set_dormant",
    "write_in_place",
    "remove_sorted",
];

fn source(relative: &str) -> String {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("src/ecs")
        .join(relative);
    fs::read_to_string(path).unwrap_or_default()
}

/// Number of lines that define `fn <name>(` or `fn <name><`, with any `pub(..)` prefix.
fn definitions(text: &str, name: &str) -> usize {
    let head = format!("fn {name}(");
    let generic_head = format!("fn {name}<");
    text.lines()
        .filter(|line| {
            let mut rest = line.trim_start();
            if let Some(after) = rest.strip_prefix("pub") {
                rest = if let Some(scoped) = after.strip_prefix('(') {
                    scoped.split_once(')').map_or("", |(_, tail)| tail)
                } else {
                    after
                }
                .trim_start();
            }
            rest.starts_with(&head) || rest.starts_with(&generic_head)
        })
        .count()
}

fn assert_lives_in(items: &[&str], home: &str) {
    let parent = source("chunk_store.rs");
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
            "`fn {name}(` must not be defined in chunk_store.rs, found {in_parent}"
        );
    }
}

#[test]
fn layout_items_live_in_chunk_store_layout() {
    assert_lives_in(&LAYOUT_ITEMS, "chunk_store/layout.rs");
}

#[test]
fn archetype_items_live_in_chunk_store_archetype() {
    assert_lives_in(&ARCHETYPE_ITEMS, "chunk_store/archetype.rs");
}

#[test]
fn migrate_items_live_in_chunk_store_migrate() {
    assert_lives_in(&MIGRATE_ITEMS, "chunk_store/migrate.rs");
}

#[test]
fn query_items_live_in_chunk_store_query() {
    assert_lives_in(&QUERY_ITEMS, "chunk_store/query.rs");
}

#[test]
fn row_items_live_in_chunk_store_rows() {
    assert_lives_in(&ROW_ITEMS, "chunk_store/rows.rs");
}

#[test]
fn compact_items_live_in_chunk_store_compact() {
    assert_lives_in(&COMPACT_ITEMS, "chunk_store/compact.rs");
}

#[test]
fn access_items_live_in_chunk_store_access() {
    assert_lives_in(&ACCESS_ITEMS, "chunk_store/access.rs");
}

#[test]
fn entity_items_live_in_chunk_store_entities() {
    assert_lives_in(&ENTITY_ITEMS, "chunk_store/entities.rs");
}
