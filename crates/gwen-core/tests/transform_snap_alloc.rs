#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::unreachable,
    clippy::todo,
    clippy::unimplemented,
    reason = "test-only code"
)]
//! Counting-allocator proof that a 2D history snap of a deep child allocates nothing once warm.
//! Native only: wasm32 has no `std::alloc::System` global allocator interpose.

#![cfg(not(target_arch = "wasm32"))]

use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;

use gwen_core::engine::EngineCore;
use gwen_core::CoreError;

struct CountingAlloc;

thread_local! {
    /// Allocations made by this thread. `Cell<usize>` has no destructor and a `const`
    /// initializer, so reading or writing it never allocates inside the allocator.
    /// A process-wide counter also counted the libtest harness thread and the other
    /// test threads, which allocate while a measured window is open.
    static ALLOCS: Cell<usize> = const { Cell::new(0) };
}

fn count_allocation() {
    ALLOCS.with(|count| count.set(count.get() + 1));
}

// SAFETY: forwards to the system allocator and only counts calls. The test process is the only user.
unsafe impl GlobalAlloc for CountingAlloc {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        count_allocation();
        // SAFETY: `layout` is the layout the caller passed to this allocator.
        unsafe { System.alloc(layout) }
    }

    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        // SAFETY: `ptr` and `layout` are the pair this allocator returned.
        unsafe { System.dealloc(ptr, layout) }
    }

    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        count_allocation();
        // SAFETY: `ptr` and `layout` are the pair this allocator returned.
        unsafe { System.realloc(ptr, layout, new_size) }
    }
}

#[global_allocator]
static GLOBAL: CountingAlloc = CountingAlloc;

fn allocs_during(body: impl FnOnce()) -> usize {
    ALLOCS.with(|count| count.set(0));
    body();
    ALLOCS.with(Cell::get)
}

#[test]
fn snap_of_a_depth_16_child_allocates_nothing_after_the_first_call() -> Result<(), CoreError> {
    let mut core = EngineCore::new(32)?;
    let root = core.create_entity()?.index();
    core.add_entity_transform(root, 1.0, 0.0, 0.0, 1.0, 1.0)?;
    let mut leaf = root;
    for _ in 0..16 {
        let child = core.create_entity()?.index();
        core.add_entity_transform(child, 1.0, 0.0, 0.0, 1.0, 1.0)?;
        core.set_entity_parent(child, leaf, false)?;
        leaf = child;
    }
    core.update_transforms();
    core.transform_history_commit()?;
    core.transform_history_commit()?;
    core.set_entity_local_position(root, 5.0, 0.0);
    // The first call grows the scratch to the depth of the tree.
    assert_eq!(u8::from(core.transform_history_snap(leaf)), 1);
    core.set_entity_local_position(root, 9.0, 0.0);
    let mut snapped = 0u8;
    let allocations = allocs_during(|| {
        snapped = u8::from(core.transform_history_snap(leaf));
    });
    assert_eq!(snapped, 1);
    assert_eq!(allocations, 0);
    Ok(())
}
