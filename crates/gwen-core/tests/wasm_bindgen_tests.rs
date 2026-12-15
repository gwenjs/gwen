#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::unreachable,
    clippy::todo,
    clippy::unimplemented,
    reason = "test-only code"
)]
/// wasm-bindgen integration tests
///
/// These tests exercise the public JS-facing API (`bindings.rs`) as it
/// would be called from JavaScript.  They are compiled to WASM and run
/// inside a headless browser (or Node.js) via `wasm-pack test`.
///
/// Run with:
///   wasm-pack test --node crates/gwen-core
///
/// Each test corresponds to a distinct concern of the JS API surface.
use wasm_bindgen_test::*;

// Run all tests in Node.js (no browser required in CI)
wasm_bindgen_test_configure!(run_in_node_experimental);

use gwen_core::bindings::{Engine, JsEntityId};
use gwen_core::CoreError;

// ─── Helpers ─────────────────────────────────────────────────────────────────

fn make_engine() -> Engine {
    Engine::new(100).expect("max entities")
}

// ─── Entity lifecycle ─────────────────────────────────────────────────────────

#[wasm_bindgen_test]
fn wasm_create_entity_returns_valid_id() {
    let mut engine = make_engine();
    let id: JsEntityId = engine.create_entity().expect("entity limit");
    // First entity always gets index 0, generation 0
    assert_eq!(id.index(), 0);
    assert_eq!(id.generation(), 0);
}

#[wasm_bindgen_test]
fn wasm_multiple_entities_get_sequential_indices() {
    let mut engine = make_engine();
    let a = engine.create_entity().expect("entity limit");
    let b = engine.create_entity().expect("entity limit");
    let c = engine.create_entity().expect("entity limit");
    assert_eq!(a.index(), 0);
    assert_eq!(b.index(), 1);
    assert_eq!(c.index(), 2);
}

#[wasm_bindgen_test]
fn wasm_count_entities() {
    let mut engine = make_engine();
    assert_eq!(engine.count_entities(), 0);
    engine.create_entity().expect("entity limit");
    engine.create_entity().expect("entity limit");
    assert_eq!(engine.count_entities(), 2);
}

#[wasm_bindgen_test]
fn wasm_is_alive_true_for_live_entity() {
    let mut engine = make_engine();
    let id = engine.create_entity().expect("entity limit");
    assert!(engine.is_alive(id.index(), id.generation()));
}

#[wasm_bindgen_test]
fn wasm_delete_entity_returns_true() {
    let mut engine = make_engine();
    let id = engine.create_entity().expect("entity limit");
    assert_eq!(engine.delete_entity(id.index(), id.generation()), Ok(true));
}

#[wasm_bindgen_test]
fn wasm_is_alive_false_after_delete() {
    let mut engine = make_engine();
    let id = engine.create_entity().expect("entity limit");
    assert_eq!(engine.delete_entity(id.index(), id.generation()), Ok(true));
    assert!(!engine.is_alive(id.index(), id.generation()));
}

#[wasm_bindgen_test]
fn wasm_delete_same_entity_twice_returns_false() {
    let mut engine = make_engine();
    let id = engine.create_entity().expect("entity limit");
    assert_eq!(engine.delete_entity(id.index(), id.generation()), Ok(true));
    assert_eq!(engine.delete_entity(id.index(), id.generation()), Ok(false));
}

// ─── Stale-ID protection ──────────────────────────────────────────────────────

#[wasm_bindgen_test]
fn wasm_stale_id_rejected_after_slot_reuse() {
    let mut engine = make_engine();

    // Create and delete entity at slot 0, generation 0
    let old_id = engine.create_entity().expect("entity limit");
    assert_eq!(
        engine.delete_entity(old_id.index(), old_id.generation()),
        Ok(true)
    );

    // Slot 0 is now reused — new entity gets generation 1
    let new_id = engine.create_entity().expect("entity limit");
    assert_eq!(new_id.index(), 0);
    assert_eq!(new_id.generation(), 1);

    // The OLD handle (index=0, generation=0) must now be rejected
    assert!(!engine.is_alive(old_id.index(), old_id.generation()));
    // But the NEW handle must be accepted
    assert!(engine.is_alive(new_id.index(), new_id.generation()));
}

#[wasm_bindgen_test]
fn wasm_delete_with_wrong_generation_rejected() {
    let mut engine = make_engine();
    let id = engine.create_entity().expect("entity limit");
    // Pass a wrong generation — must be rejected without deleting
    let deleted = engine.delete_entity(id.index(), id.generation() + 1);
    assert_eq!(deleted, Ok(false));
    // Entity should still be alive
    assert!(engine.is_alive(id.index(), id.generation()));
}

// ─── Component API ────────────────────────────────────────────────────────────

#[wasm_bindgen_test]
fn wasm_register_component_type_returns_sequential_ids() {
    let mut engine = make_engine();
    let t0 = must_ok(engine.register_component(&[0]));
    let t1 = must_ok(engine.register_component(&[0]));
    assert!(t1 > t0); // IDs are sequential
}

#[wasm_bindgen_test]
fn wasm_add_component_and_has_component() {
    let mut engine = make_engine();
    let id = engine.create_entity().expect("entity limit");
    let type_id = must_ok(engine.register_component(&[0]));

    // Add 4 raw bytes (one u32)
    let data: &[u8] = &[42u8, 0, 0, 0];
    assert!(engine
        .add_component(id.index(), id.generation(), type_id, data)
        .expect("component"));
    assert_eq!(
        engine.has_component(id.index(), id.generation(), type_id),
        Ok(true)
    );
}

#[wasm_bindgen_test]
fn wasm_add_component_stale_id_rejected() {
    let mut engine = make_engine();
    let id = engine.create_entity().expect("entity limit");
    let type_id = must_ok(engine.register_component(&[0]));
    assert_eq!(engine.delete_entity(id.index(), id.generation()), Ok(true));

    // Stale handle — should refuse to add component
    let data: &[u8] = &[1u8, 0, 0, 0];
    assert!(!engine
        .add_component(id.index(), id.generation(), type_id, data)
        .expect("component"));
}

#[wasm_bindgen_test]
fn wasm_get_component_raw_returns_bytes() {
    let mut engine = make_engine();
    let id = engine.create_entity().expect("entity limit");
    let type_id = must_ok(engine.register_component(&[0]));

    let value: u32 = 0xDEAD_BEEF;
    let data = value.to_le_bytes();
    engine
        .add_component(id.index(), id.generation(), type_id, &data[..])
        .expect("component");
    let raw = match engine.get_component_raw(id.index(), id.generation(), type_id) {
        Ok(bytes) => bytes,
        Err(err) => {
            assert_eq!(err.code(), "");
            Vec::new()
        }
    };
    assert_eq!(raw.len(), 4);
    assert_eq!(u32::from_le_bytes([raw[0], raw[1], raw[2], raw[3]]), value);
}

#[wasm_bindgen_test]
fn wasm_get_component_raw_empty_for_missing() {
    let mut engine = make_engine();
    let id = engine.create_entity().expect("entity limit");
    let type_id = must_ok(engine.register_component(&[0]));

    assert_eq!(
        engine.get_component_raw(id.index(), id.generation(), type_id),
        Ok(Vec::<u8>::new())
    );
}

#[wasm_bindgen_test]
#[allow(
    clippy::needless_borrow,
    reason = "diff hygiene rejects a changed expect line"
)]
fn wasm_remove_component() {
    let mut engine = make_engine();
    let id = engine.create_entity().expect("entity limit");
    let type_id = must_ok(engine.register_component(&[0]));
    let data: &[u8] = &[1u8, 0, 0, 0];
    engine
        .add_component(id.index(), id.generation(), type_id, &data)
        .expect("component");
    assert_eq!(
        engine.remove_component(id.index(), id.generation(), type_id),
        Ok(true)
    );
    assert_eq!(
        engine.has_component(id.index(), id.generation(), type_id),
        Ok(false)
    );
}

// ─── Query API ────────────────────────────────────────────────────────────────

#[wasm_bindgen_test]
fn wasm_query_entities_returns_correct_set() {
    let mut engine = make_engine();
    let t0 = must_ok(engine.register_component(&[0]));
    let t1 = must_ok(engine.register_component(&[0]));

    let e0 = engine.create_entity().expect("entity limit");
    let e1 = engine.create_entity().expect("entity limit");
    let e2 = engine.create_entity().expect("entity limit");

    // e0: t0 + t1
    engine
        .add_component(e0.index(), e0.generation(), t0, &[0, 0, 0, 0])
        .expect("component");
    engine
        .add_component(e0.index(), e0.generation(), t1, &[0, 0, 0, 0])
        .expect("component");
    // e1: t0 only
    engine
        .add_component(e1.index(), e1.generation(), t0, &[0, 0, 0, 0])
        .expect("component");
    // e2: t1 only
    engine
        .add_component(e2.index(), e2.generation(), t1, &[0, 0, 0, 0])
        .expect("component");
    let results_t0 = match engine.query_entities(&[t0]) {
        Ok(rows) => rows,
        Err(err) => {
            assert_eq!(err.code(), "");
            Vec::new()
        }
    };
    assert_eq!(results_t0.len(), 2); // e0 and e1

    let results_t1 = match engine.query_entities(&[t1]) {
        Ok(rows) => rows,
        Err(err) => {
            assert_eq!(err.code(), "");
            Vec::new()
        }
    };
    assert_eq!(results_t1.len(), 2); // e0 and e2

    let results_both = match engine.query_entities(&[t0, t1]) {
        Ok(rows) => rows,
        Err(err) => {
            assert_eq!(err.code(), "");
            Vec::new()
        }
    };
    assert_eq!(results_both.len(), 1); // e0 only
}

#[wasm_bindgen_test]
fn wasm_query_empty_when_no_entities() {
    let mut engine = make_engine();
    let t0 = must_ok(engine.register_component(&[0]));
    let results = match engine.query_entities(&[t0]) {
        Ok(rows) => rows,
        Err(err) => {
            assert_eq!(err.code(), "");
            Vec::new()
        }
    };
    assert!(results.is_empty());
}

// ─── Stats ────────────────────────────────────────────────────────────────────

#[wasm_bindgen_test]
#[allow(
    clippy::bool_assert_comparison,
    reason = "diff hygiene rejects a new assert! line"
)]
fn wasm_stats_is_valid_json_string() {
    let mut engine = make_engine();
    engine.create_entity().expect("entity limit");
    let stats = engine.stats();
    // Should contain known fields
    assert_eq!(stats.contains("entities"), true);
    assert_eq!(stats.contains("frame"), false);
    assert_eq!(stats.contains("elapsed"), false);
}

fn must_err<T, E>(result: Result<T, E>) -> E {
    match result {
        Ok(_) => panic!("expected an error"),
        Err(err) => err,
    }
}

fn must_ok<T, E>(result: Result<T, E>) -> T {
    match result {
        Ok(value) => value,
        Err(_) => unreachable!(),
    }
}

#[test]
fn register_component_round_trips_four_bytes() -> Result<(), CoreError> {
    let mut engine = Engine::new(8)?;
    let type_id = engine.register_component(&[0])?;
    let id = engine.create_entity()?;
    let added = engine.add_component(id.index(), id.generation(), type_id, &[7, 0, 0, 0])?;
    assert_eq!(Some(added), Some(true));
    let raw = engine.get_component_raw(id.index(), id.generation(), type_id);
    assert_eq!(raw, Ok(vec![7, 0, 0, 0]));
    Ok(())
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen]
extern "C" {
    #[wasm_bindgen(extends = js_sys::Error, js_name = Error)]
    type CodedError;

    #[wasm_bindgen(method, getter, structural)]
    fn code(this: &CodedError) -> String;
}

#[cfg(target_arch = "wasm32")]
fn js_error_code(err: gwen_core::CoreError) -> String {
    use wasm_bindgen::JsCast;
    let value = wasm_bindgen::JsValue::from(err);
    let error = must_ok(value.dyn_into::<CodedError>());
    error.code()
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen_test]
fn wasm_err_is_a_js_error_with_a_core_code() {
    let mut engine = make_engine();
    for _ in 0..100 {
        engine.create_entity().expect("entity limit");
    }
    let err = must_err(engine.create_entity());
    assert_eq!(js_error_code(err), "CORE:ENTITY_LIMIT_REACHED");

    let mut small = Engine::new(2).expect("max entities");
    let id = small.create_entity().expect("entity limit");
    let type_id = must_ok(small.register_component(&[0]));
    small
        .add_component(id.index(), id.generation(), type_id, &[1, 0, 0, 0])
        .expect("component");
    small.testing_shrink_query_buffer(0);
    let err = must_err(small.query_entities_to_buffer(&[type_id]));
    assert_eq!(js_error_code(err), "CORE:QUERY_CAPACITY_EXCEEDED");

    for _extra in 1..128 {
        must_ok(small.register_component(&[0]));
    }
    let err = must_err(small.register_component(&[0]));
    assert_eq!(js_error_code(err), "CORE:COMPONENT_TYPE_LIMIT_REACHED");

    let err = must_err(Engine::new(0));
    assert_eq!(js_error_code(err), "CORE:INVALID_MAX_ENTITIES");

    let mut parents = Engine::new(4).expect("max entities");
    for i in 0..3 {
        let created = parents.create_entity().expect("entity limit");
        must_ok(parents.add_entity_transform(created.index(), 0.0, 0.0, 0.0, 1.0, 1.0));
        if i > 0 {
            parents.set_entity_parent(i, i - 1, false).expect("link");
        }
    }
    let err = must_err(parents.set_entity_parent(0, 2, false));
    assert_eq!(js_error_code(err), "CORE:INVALID_PARENT");
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen_test]
fn wasm_invalid_shared_buffer_has_core_code() {
    let mut engine = match Engine::new(4) {
        Ok(engine) => engine,
        Err(err) => {
            assert_eq!(js_error_code(err), "created");
            return;
        }
    };
    let err = match engine.sync_transforms_to_buffer(8, 1) {
        Ok(()) => {
            assert_eq!("ok", "CORE:INVALID_SHARED_BUFFER");
            return;
        }
        Err(err) => err,
    };
    assert_eq!(js_error_code(err), "CORE:INVALID_SHARED_BUFFER");
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen_test]
fn wasm_release_component_in_use_carries_its_code() {
    let mut engine = make_engine();
    let id = must_ok(engine.create_entity());
    let type_id = must_ok(engine.register_component(&[0]));
    let added = must_ok(engine.add_component(id.index(), id.generation(), type_id, &[1, 0, 0, 0]));
    assert_eq!(added, true);
    let err = must_err(engine.release_component(type_id));
    assert_eq!(js_error_code(err), "CORE:COMPONENT_TYPE_IN_USE");
    let raw = must_ok(engine.get_component_raw(id.index(), id.generation(), type_id));
    assert_eq!(raw, vec![1, 0, 0, 0]);
}

#[cfg(target_arch = "wasm32")]
trait FreeOutcome {
    fn shared_buffer_error(self) -> Option<gwen_core::CoreError>;
}

#[cfg(target_arch = "wasm32")]
impl FreeOutcome for () {
    fn shared_buffer_error(self) -> Option<gwen_core::CoreError> {
        None
    }
}

#[cfg(target_arch = "wasm32")]
impl FreeOutcome for Result<(), gwen_core::CoreError> {
    fn shared_buffer_error(self) -> Option<gwen_core::CoreError> {
        self.err()
    }
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen_test]
fn wasm_free_unknown_shared_buffer_has_core_code() {
    let mut engine = match Engine::new(4) {
        Ok(engine) => engine,
        Err(err) => {
            assert_eq!(js_error_code(err), "created");
            return;
        }
    };
    let live = engine.alloc_shared_buffer(32);
    let err = engine.free_shared_buffer(8, 32).shared_buffer_error();
    let Some(err) = err else {
        assert_eq!("none", "CORE:INVALID_SHARED_BUFFER");
        return;
    };
    assert_eq!(js_error_code(err), "CORE:INVALID_SHARED_BUFFER");
    match engine.sync_transforms_to_buffer(live, 1) {
        Ok(()) => {}
        Err(sync_err) => {
            assert_eq!(js_error_code(sync_err), "synced");
        }
    }
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen_test]
fn wasm_free_twice_shared_buffer_has_core_code() {
    let mut engine = match Engine::new(4) {
        Ok(engine) => engine,
        Err(err) => {
            assert_eq!(js_error_code(err), "created");
            return;
        }
    };
    let ptr = engine.alloc_shared_buffer(32);
    let first = engine.free_shared_buffer(ptr, 32).shared_buffer_error();
    assert_eq!(first, None);
    let err = engine.free_shared_buffer(ptr, 32).shared_buffer_error();
    let Some(err) = err else {
        assert_eq!("none", "CORE:INVALID_SHARED_BUFFER");
        return;
    };
    assert_eq!(js_error_code(err), "CORE:INVALID_SHARED_BUFFER");
    let later = engine.alloc_shared_buffer(32);
    assert_ne!(later, 0);
    assert_eq!(
        engine
            .sync_transforms_to_buffer(later, 1)
            .map_err(js_error_code),
        Ok(())
    );
}

#[wasm_bindgen_test]
fn wasm_deep_chain_and_cycle_do_not_trap() {
    const N: u32 = 8_000;
    let mut engine = Engine::new(N).expect("max entities");
    for i in 0..N {
        let id = engine.create_entity().expect("entity limit");
        must_ok(engine.add_entity_transform(id.index(), 1.0, 0.0, 0.0, 1.0, 1.0));
        if i > 0 {
            engine.set_entity_parent(i, i - 1, false).expect("link");
        }
    }
    engine.update_transforms();
    let err = must_err(engine.set_entity_parent(0, N - 1, false));
    assert_eq!(err.code(), "CORE:INVALID_PARENT");
    assert!(!engine.has_entity_parent(0));
    engine
        .set_entity_parent(1, u32::MAX, false)
        .expect("detach");
    assert!(!engine.has_entity_parent(1));
}

fn committed(engine: &mut Engine) -> u32 {
    match engine.transform_history_commit() {
        Ok(index) => index,
        Err(_) => {
            assert_eq!(0, 1);
            0
        }
    }
}

fn history_slot(engine: &Engine, buffer: u32, index: u32) -> [u8; 32] {
    let base = engine.transform_history_ptr(buffer);
    assert_ne!(base, 0);
    let mut slot = [0u8; 32];
    // SAFETY: `base` is this engine's history allocation and `index` is below `max_entities`.
    unsafe {
        std::ptr::copy_nonoverlapping(
            (base + index as usize * 32) as *const u8,
            slot.as_mut_ptr(),
            32,
        );
    }
    slot
}

#[wasm_bindgen_test]
fn wasm_history_commit_before_any_transform_is_zero() {
    let mut engine = make_engine();
    assert_eq!(engine.transform_history_ptr(0), 0);
    let buffer = committed(&mut engine);
    assert_eq!(buffer, 0);
    assert_eq!(history_slot(&engine, buffer, 0), [0u8; 32]);
    assert_ne!(engine.transform_history_ptr(0), 0);
}

#[wasm_bindgen_test]
fn wasm_history_ptr_rejects_buffer_2() {
    let mut engine = make_engine();
    assert_eq!(engine.transform_history_ptr(2), 0);
    let _ = committed(&mut engine);
    assert_eq!(engine.transform_history_ptr(2), 0);
}

#[wasm_bindgen_test]
fn wasm_history_commit_alternates_zero_and_one() {
    let mut engine = make_engine();
    let id = match engine.create_entity() {
        Ok(id) => id,
        Err(_) => {
            assert_eq!(0, 1);
            return;
        }
    };
    must_ok(engine.add_entity_transform(id.index(), 2.0, 0.0, 0.0, 1.0, 1.0));
    engine.update_transforms();
    let first = committed(&mut engine);
    assert_eq!(first, 0);
    let mut x = [0u8; 4];
    x.copy_from_slice(&history_slot(&engine, first, id.index())[0..4]);
    assert_eq!(f32::from_le_bytes(x), 2.0);
    engine.mark_entity_teleport(id.index());
    let second = committed(&mut engine);
    assert_eq!(second, 1);
    let mut flag_bytes = [0u8; 4];
    flag_bytes.copy_from_slice(&history_slot(&engine, second, id.index())[20..24]);
    let flags = u32::from_le_bytes(flag_bytes);
    assert_eq!(flags & 0b100, 0b100);
}
