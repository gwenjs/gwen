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

#[test]
fn snap_with_no_history_allocates_nothing() -> Result<(), CoreError> {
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
    // The first call grows the scratch to the depth of the tree.
    core.transform_history_snap(leaf);
    core.set_entity_local_position(root, 9.0, 0.0);
    let mut snapped = 1u8;
    let allocations = allocs_during(|| {
        snapped = u8::from(core.transform_history_snap(leaf));
    });
    // The root at 9 and one unit per link: the node at depth 16 reads 25, with no buffer.
    assert_eq!(core.get_entity_world_x(leaf), 25.0);
    assert_eq!(snapped, 0);
    assert_eq!(allocations, 0);
    Ok(())
}

/// `x` of slot `index` in the 3D history buffer at `base`.
fn history_x_3d(base: usize, index: u32) -> f32 {
    assert_ne!(base, 0, "history buffer is allocated");
    let mut bytes = [0u8; 4];
    // SAFETY: `base` starts a live history buffer of `max_entities * 48` bytes and the caller
    // passes an index below `max_entities`; the first four bytes of a slot are its x.
    unsafe {
        std::ptr::copy_nonoverlapping(
            (base + index as usize * 48) as *const u8,
            bytes.as_mut_ptr(),
            4,
        );
    }
    f32::from_le_bytes(bytes)
}

#[test]
fn snap_3d_of_a_middle_node_of_a_depth_16_chain_allocates_nothing_after_the_first_call(
) -> Result<(), CoreError> {
    let mut core = EngineCore::new(32)?;
    let root = core.create_entity()?.index();
    core.transform3d_add(root, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0)?;
    let mut chain = vec![root];
    for _ in 0..16 {
        let child = core.create_entity()?.index();
        core.transform3d_add(child, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0)?;
        let parent = chain.last().copied().unwrap_or(root);
        core.transform3d_set_parent(child, parent)?;
        chain.push(child);
    }
    let middle = chain[8];
    let deepest = chain[16];
    core.update_transforms();
    core.transform3d_history_commit()?;
    core.transform3d_history_commit()?;
    core.transform3d_set_position(root, 5.0, 0.0, 0.0);
    // The first call grows the scratch to the depth of the tree.
    assert_eq!(u8::from(core.transform3d_history_snap(middle)), 1);
    core.transform3d_set_position(root, 9.0, 0.0, 0.0);
    let mut snapped = 0u8;
    let allocations = allocs_during(|| {
        snapped = u8::from(core.transform3d_history_snap(middle));
    });
    assert_eq!(snapped, 1);
    assert_eq!(allocations, 0);
    // The root at 9 and one unit per link: the node at depth 16 reads 25 in both buffers.
    let both = [0, 1].map(|b| history_x_3d(core.transform3d_history_ptr(b), deepest));
    assert_eq!(both, [25.0, 25.0]);
    Ok(())
}

/// The flags word of slot `index` in the history buffer at `base`, `stride` bytes a slot.
fn history_flags(base: usize, index: u32, stride: usize, flags_at: usize) -> u32 {
    assert_ne!(base, 0, "history buffer is allocated");
    let mut bytes = [0u8; 4];
    // SAFETY: `base` starts a live history buffer of `max_entities * stride` bytes and the caller
    // passes an index below `max_entities`; the flags lie inside the slot.
    unsafe {
        std::ptr::copy_nonoverlapping(
            (base + index as usize * stride + flags_at) as *const u8,
            bytes.as_mut_ptr(),
            4,
        );
    }
    u32::from_le_bytes(bytes)
}

#[test]
fn a_flip_adds_no_allocation() -> Result<(), CoreError> {
    let mut core_2d = EngineCore::new(32)?;
    let mut core_3d = EngineCore::new(32)?;
    let root_2d = core_2d.create_entity()?.index();
    core_2d.add_entity_transform(root_2d, 1.0, 0.0, 0.0, 1.0, 1.0)?;
    let root_3d = core_3d.create_entity()?.index();
    core_3d.transform3d_add(root_3d, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0)?;
    let (mut leaf_2d, mut leaf_3d) = (root_2d, root_3d);
    for _ in 0..16 {
        let child = core_2d.create_entity()?.index();
        core_2d.add_entity_transform(child, 1.0, 0.0, 0.0, 1.0, 1.0)?;
        core_2d.set_entity_parent(child, leaf_2d, false)?;
        leaf_2d = child;
        let child = core_3d.create_entity()?.index();
        core_3d.transform3d_add(child, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0)?;
        core_3d.transform3d_set_parent(child, leaf_3d)?;
        leaf_3d = child;
    }
    for _ in 0..2 {
        core_2d.update_transforms();
        core_2d.transform_history_commit()?;
        core_3d.update_transforms();
        core_3d.transform3d_history_commit()?;
    }

    // 2D `update` clones its order: the pass with no flip is the reference.
    core_2d.set_entity_local_position(root_2d, 5.0, 0.0);
    let mut written = Ok(0);
    let plain_2d = allocs_during(|| {
        core_2d.update_transforms();
        written = core_2d.transform_history_commit();
    });
    written?;
    core_2d.set_entity_local_scale(root_2d, -1.0, 1.0);
    let mut written = Ok(0);
    let flipped_2d = allocs_during(|| {
        core_2d.update_transforms();
        written = core_2d.transform_history_commit();
    });
    let flags_2d = history_flags(core_2d.transform_history_ptr(written?), leaf_2d, 32, 20);

    core_3d.transform3d_set_scale(root_3d, -1.0, 1.0, 1.0);
    let mut written = Ok(0);
    let flipped_3d = allocs_during(|| {
        core_3d.update_transforms();
        written = core_3d.transform3d_history_commit();
    });
    let flags_3d = history_flags(core_3d.transform3d_history_ptr(written?), leaf_3d, 48, 40);

    let cut = gwen_core::FLAG_HAS_TRANSFORM | gwen_core::FLAG_TELEPORT;
    assert_eq!(
        [(flags_2d, flipped_2d), (flags_3d, flipped_3d)],
        [(cut, plain_2d), (cut, 0)]
    );
    Ok(())
}
