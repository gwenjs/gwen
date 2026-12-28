use super::validate::check_collider_density;
use super::*;

/// The shape of one kind of the build record: `0` a box of half extents `a`, `b`, `c`, `1` a
/// ball of radius `a`, `2` a capsule along Y of radius `a` and half height `b`. Only the sizes
/// the kind reads are checked.
pub(super) fn primitive_shape(
    kind: u32,
    [a, b, c]: [f32; 3],
) -> Result<SharedShape, Physics3DError> {
    let read = match kind {
        0 => 3,
        1 => 1,
        2 => 2,
        _ => {
            let reason = InvalidColliderReason::UnknownShapeKind;
            return Err(Physics3DError::InvalidCollider { reason });
        }
    };
    for &size in &[a, b, c][..read] {
        check_collider_size(size)?;
    }
    Ok(match kind {
        0 => SharedShape::cuboid(a, b, c),
        1 => SharedShape::ball(a),
        _ => SharedShape::capsule_y(b, a),
    })
}

/// A capsule of radius `radius` and half height `half_height` along `axis`: `0` Y, `1` X, `2` Z.
/// The caller checks the sizes.
pub(super) fn capsule_shape(
    axis: u32,
    radius: f32,
    half_height: f32,
) -> Result<SharedShape, Physics3DError> {
    Ok(match axis {
        0 => SharedShape::capsule_y(half_height, radius),
        1 => SharedShape::capsule_x(half_height, radius),
        2 => SharedShape::capsule_z(half_height, radius),
        _ => {
            let reason = InvalidColliderReason::UnknownAxis;
            return Err(Physics3DError::InvalidCollider { reason });
        }
    })
}

/// Build a heightfield collider after validating the grid, the heights and the scale.
///
/// `rows * cols` is computed with `checked_mul` on `u32`, so an overflow is refused on wasm32
/// and native alike. parry3d 0.31.1 `shape/heightfield3.rs:91` asserts at least 2 rows and
/// columns. The sample count is checked here before `Array2::from_fn` (column-major; the
/// closure keeps the row-major order of the flat buffer).
pub(super) fn heightfield_builder(
    heights_flat: &[f32],
    rows: u32,
    cols: u32,
    scale: [f32; 3],
) -> Result<ColliderBuilder, Physics3DError> {
    if rows < 2 || cols < 2 {
        return Err(Physics3DError::InvalidShape {
            reason: InvalidShapeReason::HeightfieldTooSmall,
        });
    }
    let samples = rows
        .checked_mul(cols)
        .and_then(|count| usize::try_from(count).ok());
    if samples != Some(heights_flat.len()) {
        return Err(Physics3DError::InvalidShape {
            reason: InvalidShapeReason::HeightfieldSampleCount,
        });
    }
    for value in scale {
        check_collider_size(value)?;
    }
    for &height in heights_flat {
        check_collider_coordinate(height)?;
    }
    let rows = rows as usize;
    let cols = cols as usize;
    let heights =
        rapier3d::parry::utils::Array2::from_fn(rows, cols, |i, j| heights_flat[i * cols + j]);
    Ok(ColliderBuilder::heightfield(
        heights,
        Vector::new(scale[0], scale[1], scale[2]),
    ))
}

/// Build a trimesh collider after validating the buffers, the vertices and every index.
///
/// An index at or past the vertex count is refused before `ColliderBuilder::trimesh`. parry3d
/// 0.31.1 `shape/trimesh.rs:629` returns `Result`; a failure maps to `MeshEmpty`.
pub(super) fn trimesh_builder(
    vertices_flat: &[f32],
    indices_flat: &[u32],
) -> Result<ColliderBuilder, Physics3DError> {
    if !vertices_flat.len().is_multiple_of(3) {
        return Err(Physics3DError::InvalidMeshBuffer {
            actual: bulk_len_u32(vertices_flat.len()),
        });
    }
    if !indices_flat.len().is_multiple_of(3) {
        return Err(Physics3DError::InvalidMeshBuffer {
            actual: bulk_len_u32(indices_flat.len()),
        });
    }
    let vertex_chunks = vertices_flat.as_chunks::<3>().0;
    let index_chunks = indices_flat.as_chunks::<3>().0;
    if vertex_chunks.is_empty() || index_chunks.is_empty() {
        return Err(Physics3DError::InvalidShape {
            reason: InvalidShapeReason::MeshEmpty,
        });
    }
    for &coordinate in vertices_flat {
        check_collider_coordinate(coordinate)?;
    }
    let vertex_count = vertex_chunks.len();
    for triangle in index_chunks {
        for &index in triangle {
            if usize::try_from(index).map_or(true, |i| i >= vertex_count) {
                return Err(Physics3DError::InvalidShape {
                    reason: InvalidShapeReason::TrimeshIndexOutOfRange,
                });
            }
        }
    }
    let points: Vec<Vector> = vertex_chunks
        .iter()
        .map(|c| Vector::new(c[0], c[1], c[2]))
        .collect();
    let triangles: Vec<[u32; 3]> = index_chunks.to_vec();
    ColliderBuilder::trimesh(points, triangles).map_err(|_| Physics3DError::InvalidShape {
        reason: InvalidShapeReason::MeshEmpty,
    })
}

/// Decode a baked BVH buffer into a collider after validating the header and the mesh.
pub(super) fn bvh_builder(bvh_bytes: &[u8]) -> Result<ColliderBuilder, Physics3DError> {
    use rapier3d::geometry::TriMesh;
    let failure = |reason| Physics3DError::BvhLoadFailed { reason };
    let Some((header, payload)) = bvh_bytes.split_at_checked(8) else {
        return Err(failure(BvhLoadReason::TooShort));
    };
    if !header.starts_with(b"GBVH") {
        return Err(failure(BvhLoadReason::BadMagic));
    }
    let file_major = u16::from_le_bytes([header[4], header[5]]);
    let file_minor = u16::from_le_bytes([header[6], header[7]]);
    if (file_major, file_minor) != crate::physics3d::RAPIER_VERSION {
        return Err(failure(BvhLoadReason::VersionMismatch));
    }
    let decoded: Result<(TriMesh, usize), _> =
        bincode::serde::decode_from_slice(payload, bincode::config::standard());
    let Ok((trimesh, _)) = decoded else {
        return Err(failure(BvhLoadReason::DecodeFailed));
    };
    if !decoded_mesh_is_valid(&trimesh) {
        return Err(failure(BvhLoadReason::InvalidMesh));
    }
    Ok(ColliderBuilder::new(rapier3d::geometry::SharedShape::new(
        trimesh,
    )))
}

/// Check triangle indices, BVH leaf ids, and non-empty finite vertices.
fn decoded_mesh_is_valid(mesh: &rapier3d::geometry::TriMesh) -> bool {
    let vertices = mesh.vertices();
    let triangles = mesh.indices();
    if vertices.is_empty() || triangles.is_empty() {
        return false;
    }
    let coordinates_ok = vertices
        .iter()
        .flat_map(|v| v.to_array())
        .all(|c| check_collider_coordinate(c).is_ok());
    let indices_ok = triangles
        .iter()
        .flatten()
        .all(|&i| usize::try_from(i).is_ok_and(|i| i < vertices.len()));
    let leaves_ok = mesh
        .bvh()
        .leaves(|_| true)
        .all(|leaf| usize::try_from(leaf).is_ok_and(|i| i < triangles.len()));
    coordinates_ok && indices_ok && leaves_ok
}

/// Validate one 12-float compound part and build its collider.
pub(super) fn compound_part(
    chunk: &[f32; 12],
    layer_bits: u32,
    mask_bits: u32,
) -> Result<(ColliderBuilder, ColliderParams), Physics3DError> {
    let unknown = || Physics3DError::InvalidCompound {
        reason: InvalidCompoundReason::UnknownShapeType,
    };
    let kind = chunk[0];
    if !(kind.fract() == 0.0 && (0.0..=2.0).contains(&kind)) {
        return Err(unknown());
    }
    let (p0, p1, p2) = (chunk[1], chunk[2], chunk[3]);
    let mut builder = match kind as u32 {
        COMPOUND_SHAPE_BOX => {
            check_collider_size(p0)?;
            check_collider_size(p1)?;
            check_collider_size(p2)?;
            ColliderBuilder::cuboid(p0, p1, p2)
        }
        COMPOUND_SHAPE_SPHERE => {
            check_collider_size(p0)?;
            ColliderBuilder::ball(p0)
        }
        COMPOUND_SHAPE_CAPSULE => {
            check_collider_size(p0)?;
            check_collider_size(p1)?;
            ColliderBuilder::capsule_y(p1, p0)
        }
        _ => return Err(unknown()),
    };
    // Word 4 is the density of a sensor, 0 for none. A solid's is not read.
    let (density, is_sensor) = (chunk[4], chunk[8] != 0.0);
    if is_sensor && density != 0.0 {
        check_collider_density(density)?;
        builder = builder.density(density);
    } else {
        builder.user_data = super::mass::LEFT_OUT;
    }
    let id = chunk[11];
    check_collider_density(id)?;
    let params = ColliderParams {
        offset_x: chunk[5],
        offset_y: chunk[6],
        offset_z: chunk[7],
        is_sensor,
        friction: chunk[9],
        restitution: chunk[10],
        layer_bits,
        mask_bits,
        collider_id: id as u32,
    };
    check_collider_params(&params)?;
    Ok((builder, params))
}

/// Build a convex-hull collider with the fallible `try_convex_hull`.
pub(super) fn convex_builder(
    vertices_flat: &[f32],
    density: f32,
) -> Result<ColliderBuilder, Physics3DError> {
    check_collider_density(density)?;
    let chunks = vertices_flat.as_chunks::<3>().0;
    if chunks.len() < 4 {
        return Err(Physics3DError::InvalidShape {
            reason: InvalidShapeReason::ConvexTooFewPoints,
        });
    }
    for coordinate in chunks.iter().flatten() {
        check_collider_coordinate(*coordinate)?;
    }
    let points: Vec<Vector> = chunks
        .iter()
        .map(|c| Vector::new(c[0], c[1], c[2]))
        .collect();
    let degenerate = || Physics3DError::InvalidShape {
        reason: InvalidShapeReason::ConvexDegenerate,
    };
    let (hull_points, hull_triangles) =
        rapier3d::parry::transformation::try_convex_hull(&points).map_err(|_| degenerate())?;
    let polyhedron =
        rapier3d::parry::shape::ConvexPolyhedron::from_convex_mesh(hull_points, &hull_triangles)
            .ok_or_else(degenerate)?;
    Ok(ColliderBuilder::new(rapier3d::geometry::SharedShape::new(polyhedron)).density(density))
}
