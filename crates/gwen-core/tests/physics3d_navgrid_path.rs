//! Nav grid upload and 3D path search through the public physics3d exports.
//!
//! Native only. Run with `--features physics3d`. Each upload passes an owned copy of the
//! cells to the export.
//! `worst_accepted_grid_search` is ignored by default; its rustdoc in `pathfinding.rs` names the
//! command that measures it.

#![cfg(feature = "physics3d")]

use gwen_core::bindings::Engine;
use gwen_core::physics3d::{PathRequestReject, Physics3DError, MAX_NAVGRID_CELLS, MAX_PATH_COORD};

type Outcome = Result<(), Physics3DError>;

const NAN: f32 = f32::NAN;
const INF: f32 = f32::INFINITY;

fn engine() -> Result<Engine, Physics3DError> {
    let mut e = Engine::new(4).map_err(Physics3DError::Core)?;
    e.physics3d_init(0.0, -9.81, 0.0, 4);
    Ok(e)
}

fn invalid_grid(w: u32, h: u32, d: u32) -> Physics3DError {
    Physics3DError::InvalidNavGrid { w, h, d }
}

fn bad_request(reason: PathRequestReject) -> Physics3DError {
    Physics3DError::InvalidPathRequest { reason }
}

/// Uploads `cells` as a `w x h x d` grid with cell size 1 and origin 0.
fn upload(e: &mut Engine, cells: &[u8], w: u32, h: u32, d: u32) -> Outcome {
    upload_cells(e, cells, w, h, d, 1.0, [0.0, 0.0, 0.0])
}

/// Uploads an all-open `w x h x d` grid with the given cell size and origin.
fn upload_open(
    e: &mut Engine,
    dims: [u32; 3],
    cell_size: f32,
    origin: [f32; 3],
) -> Result<(), Physics3DError> {
    let cells = vec![0u8; dims[0] as usize * dims[1] as usize * dims[2] as usize];
    upload_cells(e, &cells, dims[0], dims[1], dims[2], cell_size, origin)
}

/// Passes an owned copy of `cells` to the export.
fn upload_cells(
    e: &mut Engine,
    cells: &[u8],
    w: u32,
    h: u32,
    d: u32,
    cell_size: f32,
    origin: [f32; 3],
) -> Outcome {
    e.physics3d_init_navgrid_3d(
        cells.to_vec(),
        w,
        h,
        d,
        cell_size,
        origin[0],
        origin[1],
        origin[2],
    )
}

/// Reads the first `count` waypoints of this engine's path buffer.
fn path(e: &Engine, count: u32) -> Result<Vec<f32>, Physics3DError> {
    let buffer = e.physics3d_path_buffer()?;
    Ok(buffer[..count as usize * 3].to_vec())
}

fn find(e: &mut Engine, from: [f32; 3], to: [f32; 3]) -> Result<u32, Physics3DError> {
    e.physics3d_find_path_3d(from[0], from[1], from[2], to[0], to[1], to[2])
}

/// A 3x1x3 open grid with a known path primed in the buffer: (1,0,0) to (1,0,2), 3 waypoints.
fn primed() -> Result<Engine, Physics3DError> {
    let mut e = engine()?;
    upload(&mut e, &[0; 9], 3, 1, 3)?;
    assert_eq!(find(&mut e, [1.0, 0.0, 0.0], [1.0, 0.0, 2.0]), Ok(3));
    Ok(e)
}

const PRIMED_PATH: [f32; 9] = [1.0, 0.0, 0.0, 1.0, 0.0, 1.0, 1.0, 0.0, 2.0];

// --- no world, no grid ---

#[test]
fn init_and_find_without_a_world_return_not_initialized() -> Outcome {
    let mut e = Engine::new(4).map_err(Physics3DError::Core)?;
    assert_eq!(
        upload(&mut e, &[0; 9], 3, 1, 3),
        Err(Physics3DError::WorldNotInitialized)
    );
    assert_eq!(
        find(&mut e, [0.0; 3], [1.0; 3]),
        Err(Physics3DError::WorldNotInitialized)
    );
    assert_eq!(
        e.physics3d_get_path_buffer_ptr_3d(),
        Err(Physics3DError::WorldNotInitialized)
    );
    Ok(())
}

#[test]
fn find_without_a_grid_returns_navgrid_not_initialized() -> Outcome {
    let mut e = engine()?;
    assert_eq!(
        find(&mut e, [0.0; 3], [1.0; 3]),
        Err(Physics3DError::NavGridNotInitialized)
    );
    Ok(())
}

#[test]
fn second_init_drops_the_grid_and_renews_the_path_buffer() -> Outcome {
    let mut e = primed()?;
    assert_eq!(path(&e, 3)?, PRIMED_PATH);
    e.physics3d_init(0.0, -9.81, 0.0, 4);
    assert_eq!(
        find(&mut e, [1.0, 0.0, 0.0], [1.0, 0.0, 2.0]),
        Err(Physics3DError::NavGridNotInitialized)
    );
    assert_eq!(path(&e, 3)?, [0.0; 9]);
    upload(&mut e, &[0; 9], 3, 1, 3)?;
    assert_eq!(find(&mut e, [1.0, 0.0, 0.0], [1.0, 0.0, 2.0]), Ok(3));
    assert_eq!(path(&e, 3)?, PRIMED_PATH);
    Ok(())
}

// --- dimensions ---

#[test]
fn zero_dimension_is_refused_and_keeps_the_previous_grid() -> Outcome {
    let mut e = primed()?;
    for (w, h, d) in [(0, 1, 3), (3, 0, 3), (3, 1, 0), (0, 0, 0)] {
        assert_eq!(upload(&mut e, &[0; 9], w, h, d), Err(invalid_grid(w, h, d)));
    }
    assert_eq!(find(&mut e, [1.0, 0.0, 0.0], [1.0, 0.0, 2.0]), Ok(3));
    assert_eq!(path(&e, 3)?, PRIMED_PATH);
    Ok(())
}

#[test]
fn overflowing_cell_count_is_refused_and_keeps_the_previous_grid() -> Outcome {
    let mut e = primed()?;
    // The slice is one full cap. The dimensions below overflow `checked_mul` or sit above the
    // cap, so the export refuses them and the earlier grid stays.
    let cells = vec![0u8; MAX_NAVGRID_CELLS];
    // u32::MAX cubed overflows usize on a 64-bit host. 65536 x 65536 overflows usize on wasm32
    // and is far above the cap on a 64-bit host. 2 * 2147516409 * 4294901775 is 2^64 + 1900334:
    // it overflows a 64-bit usize and wraps to a count below the cap, so only `checked_mul`
    // refuses it.
    for (w, h, d) in [
        (u32::MAX, u32::MAX, u32::MAX),
        (65_536, 65_536, 1),
        (65_536, 65_536, 65_536),
        (u32::MAX, 2, 1),
        (2, 2_147_516_409, 4_294_901_775),
    ] {
        assert_eq!(upload(&mut e, &cells, w, h, d), Err(invalid_grid(w, h, d)));
    }
    assert_eq!(find(&mut e, [1.0, 0.0, 0.0], [1.0, 0.0, 2.0]), Ok(3));
    assert_eq!(path(&e, 3)?, PRIMED_PATH);
    Ok(())
}

#[test]
fn cell_count_at_the_cap_is_accepted_and_one_above_is_refused() -> Outcome {
    let cap = u32::try_from(MAX_NAVGRID_CELLS).map_err(|_| invalid_grid(0, 0, 0))?;
    let mut e = engine()?;
    let cells = vec![0u8; MAX_NAVGRID_CELLS];
    assert_eq!(upload(&mut e, &cells, cap, 1, 1), Ok(()));
    assert_eq!(find(&mut e, [0.0; 3], [2.0, 0.0, 0.0]), Ok(3));
    assert_eq!(
        path(&e, 3)?,
        vec![0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 2.0, 0.0, 0.0]
    );

    assert_eq!(
        upload(&mut e, &cells, cap + 1, 1, 1),
        Err(invalid_grid(cap + 1, 1, 1))
    );
    assert_eq!(
        upload(&mut e, &cells, 1, cap + 1, 1),
        Err(invalid_grid(1, cap + 1, 1))
    );
    assert_eq!(
        upload(&mut e, &cells, 1, 1, cap + 1),
        Err(invalid_grid(1, 1, cap + 1))
    );
    // The refusals kept the accepted grid.
    assert_eq!(find(&mut e, [0.0; 3], [2.0, 0.0, 0.0]), Ok(3));
    Ok(())
}

#[test]
fn a_cubic_grid_at_the_cap_is_accepted_and_a_larger_one_is_refused() -> Outcome {
    assert_eq!(64usize.pow(3), MAX_NAVGRID_CELLS);
    let mut e = engine()?;
    assert_eq!(upload_open(&mut e, [64, 64, 64], 1.0, [0.0; 3]), Ok(()));
    assert_eq!(find(&mut e, [0.0; 3], [2.0, 0.0, 0.0]), Ok(3));
    let cells = vec![0u8; MAX_NAVGRID_CELLS];
    assert_eq!(
        upload(&mut e, &cells, 65, 64, 64),
        Err(invalid_grid(65, 64, 64))
    );
    assert_eq!(
        upload(&mut e, &cells, 128, 128, 128),
        Err(invalid_grid(128, 128, 128))
    );
    // The refusals kept the accepted grid.
    assert_eq!(find(&mut e, [0.0; 3], [2.0, 0.0, 0.0]), Ok(3));
    Ok(())
}

#[test]
fn navgrid_export_refuses_a_slice_shorter_than_the_cells() -> Outcome {
    let mut e = primed()?;
    // 3 x 1 x 3 needs 9 cells. Eight bytes is one short.
    let refused = upload(&mut e, &[0; 8], 3, 1, 3);
    let message = match &refused {
        Err(err) => err.to_string(),
        Ok(()) => String::new(),
    };
    assert_eq!(refused, Err(invalid_grid(3, 1, 3)));
    assert_eq!(message.match_indices("number of cell bytes").count(), 1);
    assert_eq!(find(&mut e, [1.0, 0.0, 0.0], [1.0, 0.0, 2.0]), Ok(3));
    assert_eq!(path(&e, 3)?, PRIMED_PATH);
    Ok(())
}

#[test]
fn navgrid_export_refuses_a_slice_longer_than_the_cells() -> Outcome {
    let mut e = primed()?;
    // 3 x 1 x 3 needs 9 cells. Ten bytes is one long.
    assert_eq!(
        upload(&mut e, &[0; 10], 3, 1, 3),
        Err(invalid_grid(3, 1, 3))
    );
    assert_eq!(find(&mut e, [1.0, 0.0, 0.0], [1.0, 0.0, 2.0]), Ok(3));
    assert_eq!(path(&e, 3)?, PRIMED_PATH);
    Ok(())
}

#[test]
fn navgrid_export_refuses_an_empty_slice() -> Outcome {
    let mut e = primed()?;
    // 3 x 1 x 3 needs 9 cells. An empty slice has none.
    assert_eq!(upload(&mut e, &[], 3, 1, 3), Err(invalid_grid(3, 1, 3)));
    assert_eq!(find(&mut e, [1.0, 0.0, 0.0], [1.0, 0.0, 2.0]), Ok(3));
    assert_eq!(path(&e, 3)?, PRIMED_PATH);
    Ok(())
}

// --- accepted requests keep their results ---

#[test]
fn open_grid_path_is_unchanged() -> Outcome {
    let e = primed()?;
    assert_eq!(path(&e, 3)?, PRIMED_PATH);
    Ok(())
}

#[test]
fn cell_size_and_origin_scale_the_waypoints() -> Outcome {
    let mut e = engine()?;
    upload_open(&mut e, [3, 1, 3], 2.0, [10.0, 0.0, 10.0])?;
    assert_eq!(find(&mut e, [10.0, 0.0, 10.0], [14.0, 0.0, 10.0]), Ok(3));
    assert_eq!(
        path(&e, 3)?,
        vec![10.0, 0.0, 10.0, 12.0, 0.0, 10.0, 14.0, 0.0, 10.0]
    );
    Ok(())
}

#[test]
fn negative_cell_size_still_mirrors_the_grid() -> Outcome {
    let mut e = engine()?;
    upload_open(&mut e, [3, 1, 3], -1.0, [0.0; 3])?;
    assert_eq!(find(&mut e, [0.0; 3], [-2.0, 0.0, 0.0]), Ok(3));
    assert_eq!(
        path(&e, 3)?,
        vec![0.0, 0.0, 0.0, -1.0, 0.0, 0.0, -2.0, 0.0, 0.0]
    );
    Ok(())
}

// --- no way ---

/// Uploads `cells` as a `w x 1 x d` grid over a primed path, then checks that `from` to `to`
/// has no way: no waypoint, and the buffer keeps the primed path.
fn no_way(cells: &[u8], w: u32, d: u32, from: [f32; 3], to: [f32; 3]) -> Outcome {
    let mut e = primed()?;
    upload(&mut e, cells, w, 1, d)?;
    assert_eq!(find(&mut e, from, to), Ok(0), "{from:?} -> {to:?}");
    assert_eq!(path(&e, 3)?, PRIMED_PATH, "{from:?} -> {to:?}");
    Ok(())
}

#[test]
fn a_closed_in_goal_gives_no_path() -> Outcome {
    // The whole z = 1 row is solid.
    no_way(
        &[0, 0, 0, 1, 1, 1, 0, 0, 0],
        3,
        3,
        [1.0, 0.0, 0.0],
        [1.0, 0.0, 2.0],
    )?;
    // The far corner of a 5x1x5 grid, closed by (3, 0, 4) and (4, 0, 3).
    let mut cells = [0u8; 25];
    cells[3 + 4 * 5] = 1;
    cells[4 + 3 * 5] = 1;
    no_way(&cells, 5, 5, [0.0; 3], [4.0, 0.0, 4.0])
}

#[test]
fn an_end_in_a_wall_gives_no_path() -> Outcome {
    let cells = [0, 0, 0, 0, 1, 0, 0, 0, 0];
    let wall = [1.0, 0.0, 1.0];
    for (from, to) in [(wall, [0.0; 3]), ([0.0; 3], wall), (wall, wall)] {
        no_way(&cells, 3, 3, from, to)?;
    }
    Ok(())
}

#[test]
fn an_end_outside_the_grid_gives_no_path() -> Outcome {
    for (from, to) in [
        ([0.0, 0.0, 0.0], [3.0, 0.0, 0.0]),
        ([0.0, 0.0, 0.0], [900.0, 0.0, 0.0]),
        ([-1.0, 0.0, 0.0], [2.0, 0.0, 0.0]),
        ([-0.5, 0.0, 0.0], [2.0, 0.0, 0.0]),
        ([0.0, 0.0, 0.0], [2.5, 0.0, 0.0]),
        ([0.0, 0.0, 0.0], [2.0, 1.0, 0.0]),
        ([0.0, -1.0, 0.0], [2.0, 0.0, 0.0]),
        ([0.0, 0.0, 0.0], [0.0, 0.0, -1.0]),
        ([0.0, 0.0, 0.0], [0.0, 0.0, 3.0]),
        ([3.0, 0.0, 0.0], [3.0, 0.0, 0.0]),
    ] {
        no_way(&[0; 9], 3, 3, from, to)?;
    }
    Ok(())
}

/// A 3x4x5 open grid, cell size 2, origin (10, -4, 6). On each axis and side, one coordinate of
/// (12, -2, 8) changes: `inside` still rounds onto the edge cell and `outside` is the first value
/// that rounds past it. Each point is the goal, then the start. The TypeScript table
/// `no-way-cases.ts` holds the same values.
#[test]
fn each_edge_is_inside_and_the_next_point_is_outside() -> Outcome {
    const OTHER: [f32; 3] = [12.0, -2.0, 8.0];
    // (axis, inside, outside, cells from OTHER to the edge cell)
    let edges: [(usize, f32, f32, &[[f32; 3]]); 6] = [
        (0, 9.25, 9.0, &[OTHER, [10.0, -2.0, 8.0]]),
        (0, 14.75, 15.0, &[OTHER, [14.0, -2.0, 8.0]]),
        (1, -4.75, -5.0, &[OTHER, [12.0, -4.0, 8.0]]),
        (1, 2.75, 3.0, &[OTHER, [12.0, 0.0, 8.0], [12.0, 2.0, 8.0]]),
        (2, 5.25, 5.0, &[OTHER, [12.0, -2.0, 6.0]]),
        (
            2,
            14.75,
            15.0,
            &[
                OTHER,
                [12.0, -2.0, 10.0],
                [12.0, -2.0, 12.0],
                [12.0, -2.0, 14.0],
            ],
        ),
    ];
    let mut e = engine()?;
    upload_open(&mut e, [3, 4, 5], 2.0, [10.0, -4.0, 6.0])?;
    let mut answers = Vec::new();
    let mut expected = Vec::new();
    for (axis, inside, outside, cells) in edges {
        for (value, waypoints) in [(inside, cells), (outside, &[])] {
            let mut point = OTHER;
            point[axis] = value;
            let back: Vec<[f32; 3]> = waypoints.iter().rev().copied().collect();
            for (from, to, way) in [(OTHER, point, waypoints.to_vec()), (point, OTHER, back)] {
                let count = find(&mut e, from, to)?;
                answers.push((from, to, path(&e, count)?));
                expected.push((from, to, way.concat()));
            }
        }
    }
    assert_eq!(answers, expected);
    Ok(())
}

// --- request bounds ---

/// Refuses `from` to `to` with `reason`, then checks the buffer and the grid kept their state.
fn refuse(from: [f32; 3], to: [f32; 3], reason: PathRequestReject) -> Outcome {
    let mut e = primed()?;
    assert_eq!(find(&mut e, from, to), Err(bad_request(reason)));
    assert_eq!(path(&e, 3)?, PRIMED_PATH);
    assert_eq!(find(&mut e, [1.0, 0.0, 0.0], [1.0, 0.0, 2.0]), Ok(3));
    assert_eq!(path(&e, 3)?, PRIMED_PATH);
    Ok(())
}

#[test]
fn non_finite_coordinates_are_refused_on_every_argument() -> Outcome {
    for bad in [NAN, INF, -INF] {
        for axis in 0..3 {
            let mut from = [1.0, 0.0, 0.0];
            let mut to = [1.0, 0.0, 2.0];
            from[axis] = bad;
            refuse(from, to, PathRequestReject::NonFinite)?;
            from[axis] = 1.0;
            to[axis] = bad;
            refuse(from, to, PathRequestReject::NonFinite)?;
        }
    }
    Ok(())
}

#[test]
fn coordinates_past_the_cell_bound_are_refused_on_every_argument() -> Outcome {
    let past = (MAX_PATH_COORD as f32) + 1.0;
    let values = [
        past,
        -past,
        1e30,
        -1e30,
        2_147_483_648.0,
        -2_147_483_904.0,
        3.0e9,
        f32::MAX,
        f32::MIN,
    ];
    for bad in values {
        for axis in 0..3 {
            let mut from = [1.0, 0.0, 0.0];
            let mut to = [1.0, 0.0, 2.0];
            from[axis] = bad;
            refuse(from, to, PathRequestReject::CoordOutOfRange)?;
            from[axis] = 1.0;
            to[axis] = bad;
            refuse(from, to, PathRequestReject::CoordOutOfRange)?;
        }
    }
    Ok(())
}

#[test]
fn coordinates_at_the_cell_bound_are_accepted_and_find_no_way() -> Outcome {
    let edge = MAX_PATH_COORD as f32;
    let mut e = primed()?;
    for target in [[edge, 0.0, 0.0], [-edge, 0.0, 0.0], [0.0, edge, -edge]] {
        assert_eq!(find(&mut e, [1.0, 0.0, 0.0], target), Ok(0));
        assert_eq!(find(&mut e, target, [edge, edge, edge]), Ok(0));
        assert_eq!(path(&e, 3)?, PRIMED_PATH);
    }
    Ok(())
}

#[test]
fn zero_nan_and_tiny_cell_size_are_refused_when_the_search_runs() -> Outcome {
    let mut e = engine()?;
    upload_open(&mut e, [3, 1, 3], 0.0, [0.0; 3])?;
    assert_eq!(
        find(&mut e, [0.0; 3], [1.0, 0.0, 0.0]),
        Err(bad_request(PathRequestReject::NonFinite))
    );
    assert_eq!(
        find(&mut e, [1.0, 0.0, 0.0], [0.0; 3]),
        Err(bad_request(PathRequestReject::NonFinite))
    );
    upload_open(&mut e, [3, 1, 3], NAN, [0.0; 3])?;
    assert_eq!(
        find(&mut e, [0.0; 3], [1.0, 0.0, 0.0]),
        Err(bad_request(PathRequestReject::NonFinite))
    );
    upload_open(&mut e, [3, 1, 3], 1e-30, [0.0; 3])?;
    assert_eq!(
        find(&mut e, [0.0; 3], [1.0, 0.0, 0.0]),
        Err(bad_request(PathRequestReject::CoordOutOfRange))
    );
    Ok(())
}

#[test]
fn non_finite_origin_is_refused_when_the_search_runs() -> Outcome {
    let mut e = engine()?;
    for origin in [[NAN, 0.0, 0.0], [0.0, INF, 0.0], [0.0, 0.0, -INF]] {
        upload_open(&mut e, [3, 1, 3], 1.0, origin)?;
        assert_eq!(
            find(&mut e, [0.0; 3], [1.0, 0.0, 0.0]),
            Err(bad_request(PathRequestReject::NonFinite))
        );
    }
    Ok(())
}

// --- node bounds ---

/// Uploads an open grid, primes a path, refuses `from` to `to` as a coordinate, and checks the
/// buffer kept the primed path.
fn refuse_node(
    dims: [u32; 3],
    cell_size: f32,
    origin: [f32; 3],
    from: [f32; 3],
    to: [f32; 3],
) -> Outcome {
    let mut e = primed()?;
    upload_open(&mut e, dims, cell_size, origin)?;
    assert_eq!(
        find(&mut e, from, to),
        Err(bad_request(PathRequestReject::CoordOutOfRange))
    );
    assert_eq!(path(&e, 3)?, PRIMED_PATH);
    Ok(())
}

#[test]
fn a_node_that_overflows_f32_is_refused_before_the_write() -> Outcome {
    // At cell size 2e38 on a 2x1x2 grid, 2.9e38 is cell 1 (node 2e38, fits) and 3.3e38 is cell 2
    // (node 4e38, past f32::MAX).
    let mut e = engine()?;
    upload_open(&mut e, [2, 1, 2], 2.0e38, [0.0; 3])?;
    assert_eq!(find(&mut e, [2.9e38, 0.0, 0.0], [2.9e38, 0.0, 0.0]), Ok(1));
    assert_eq!(path(&e, 1)?, vec![2.0e38, 0.0, 0.0]);
    // Each refusal puts exactly one end coordinate past f32: every axis, both ends, both signs.
    for axis in 0..3 {
        for sign in [1.0, -1.0] {
            let mut far = [0.0; 3];
            far[axis] = 3.3e38 * sign;
            refuse_node([2, 1, 2], 2.0e38, [0.0; 3], far, [0.0; 3])?;
            refuse_node([2, 1, 2], 2.0e38, [0.0; 3], [0.0; 3], far)?;
        }
    }
    Ok(())
}

#[test]
fn a_grid_cell_that_overflows_f32_is_refused_even_when_both_end_cells_fit() -> Outcome {
    // Cell size 1e37: cell 34 is 3.4e38 and fits, cell 35 is 3.5e38 and is past f32::MAX
    // (3.4028e38). The wall of the z = 1 row leaves a gap only in the last three cells, so the
    // route runs through the far end of the grid although the end cells are at x = 0.
    let walled = |width: u32| -> Result<Engine, Physics3DError> {
        let mut e = engine()?;
        let mut cells = vec![0u8; width as usize * 3];
        for x in 0..width as usize - 3 {
            cells[x + width as usize] = 1;
        }
        upload_cells(&mut e, &cells, width, 1, 3, 1.0e37, [0.0; 3])?;
        Ok(e)
    };
    let mut fits = walled(35)?;
    assert_eq!(find(&mut fits, [0.0; 3], [0.0, 0.0, 2.0e37]), Ok(67));
    let mut over = walled(36)?;
    assert_eq!(
        find(&mut over, [0.0; 3], [0.0, 0.0, 2.0e37]),
        Err(bad_request(PathRequestReject::CoordOutOfRange))
    );
    Ok(())
}

#[test]
fn an_origin_that_pushes_a_node_past_f32_is_refused() -> Outcome {
    // Origin 2e38, cell size 2e38: 2.9e38 is cell 0 (node 2e38, fits), 3.3e38 is cell 1 (node 4e38).
    let mut e = engine()?;
    upload_open(&mut e, [1, 1, 1], 2.0e38, [2.0e38, 0.0, 0.0])?;
    assert_eq!(find(&mut e, [2.9e38, 0.0, 0.0], [2.9e38, 0.0, 0.0]), Ok(1));
    refuse_node(
        [1, 1, 1],
        2.0e38,
        [2.0e38, 0.0, 0.0],
        [3.3e38, 0.0, 0.0],
        [2.0e38, 0.0, 0.0],
    )
}

#[test]
fn two_engines_keep_their_own_path_when_one_cell_size_overflows() -> Outcome {
    let mut safe = primed()?;
    let mut huge = engine()?;
    upload_open(&mut huge, [2, 1, 2], 2.0e38, [0.0; 3])?;
    assert_eq!(
        find(&mut huge, [3.3e38, 0.0, 0.0], [0.0; 3]),
        Err(bad_request(PathRequestReject::CoordOutOfRange))
    );
    assert_eq!(path(&safe, 3)?, PRIMED_PATH);
    assert_eq!(find(&mut safe, [1.0, 0.0, 0.0], [1.0, 0.0, 2.0]), Ok(3));
    Ok(())
}

#[test]
fn max_path_coord_is_the_last_exact_cell_below_two_to_the_24() {
    assert_eq!(MAX_PATH_COORD, (1 << 24) - 1);
}

// --- measurement ---

/// The worst accepted search: an open cubic grid whose far corner walls close in, so A* visits
/// every cell it can reach and finds no route. The side comes from `GWEN_NAVGRID_SIDE` (default 64) so one build measures
/// several sizes; a side whose cube is above the cap is refused and the test fails on the upload.
/// Ignored by default because it takes seconds in a debug build.
#[test]
#[ignore = "measurement: run on demand, see MAX_NAVGRID_CELLS"]
fn worst_accepted_grid_search() -> Outcome {
    let side = std::env::var("GWEN_NAVGRID_SIDE")
        .ok()
        .and_then(|v| v.parse::<u32>().ok())
        .unwrap_or(64);
    let mut e = engine()?;
    let n = side as usize;
    let mut cells = vec![0u8; n * n * n];
    // The three neighbours of the far corner: one step back on x, on y and on z.
    for step in [1, n, n * n] {
        cells[n * n * n - 1 - step] = 1;
    }
    upload(&mut e, &cells, side, side, side)?;
    let far = side as f32 - 1.0;
    assert_eq!(find(&mut e, [0.0; 3], [far; 3]), Ok(0));
    Ok(())
}
