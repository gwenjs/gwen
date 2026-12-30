use super::*;

/// The direction of a cast as a unit vector, so that Rapier's time of impact is in metres.
///
/// A unit direction goes through with the same bits: its `f32` length is not exactly 1, so
/// it is not divided. Over 10 million random directions normalised in `f64` then rounded to
/// `f32`, as JavaScript does, the squared length was at most `EPSILON` away from 1. The
/// bound is `4 * EPSILON`.
///
/// The exports refuse a zero or not finite direction first (`reject_query_direction`).
fn unit_direction(dx: f32, dy: f32, dz: f32) -> Vector {
    let direction = Vector::new(dx, dy, dz);
    if (direction.length_squared() - 1.0).abs() <= 4.0 * f32::EPSILON {
        return direction;
    }
    // Divide by the largest component first: no huge or tiny square is then taken.
    let scale = dx.abs().max(dy.abs()).max(dz.abs());
    Vector::new(dx / scale, dy / scale, dz / scale).normalize()
}

impl PhysicsWorld3D {
    // ── RFC-07: Spatial queries ───────────────────────────────────────────────

    /// Build a Rapier [`SharedShape`] from a compact 4-value encoding.
    ///
    /// Encoding (matches TypeScript `encodeShape`):
    /// - `0` — Box: `[0, half_x, half_y, half_z]`
    /// - `1` — Ball: `[1, radius, _, _]`
    /// - `2` — Capsule (Y-axis): `[2, radius, half_height, _]`
    ///
    /// Returns a unit-sphere as fallback for unknown shape types.
    fn decode_shape(shape_type: u32, p0: f32, p1: f32, p2: f32) -> SharedShape {
        match shape_type {
            0 => SharedShape::cuboid(p0, p1, p2),
            1 => SharedShape::ball(p0),
            2 => SharedShape::capsule_y(p1, p0),
            _ => SharedShape::ball(0.5),
        }
    }

    /// Build the [`QueryFilter`] of a query.
    ///
    /// A query is in no group: `mask` alone says what it sees, not what a collider lists. It
    /// skips the body of `ignore`, `u32::MAX` skips nothing.
    fn make_query_filter(&self, _layers: u32, mask: u32, ignore: u32) -> QueryFilter<'static> {
        let mut filter = QueryFilter::new().groups(InteractionGroups::new(
            Group::NONE,
            Group::from_bits_truncate(mask),
            InteractionTestMode::Or,
        ));
        if ignore != u32::MAX {
            if let Some(&body) = self.entity_handles.get(&ignore) {
                filter = filter.exclude_rigid_body(body);
            }
        }
        filter
    }

    fn query_pipeline<'a>(&'a self, filter: QueryFilter<'a>) -> QueryPipeline<'a> {
        self.broad_phase.as_query_pipeline(
            self.narrow_phase.query_dispatcher(),
            &self.rigid_body_set,
            &self.collider_set,
            filter,
        )
    }

    /// Cast a ray and return the first hit.
    ///
    /// # Arguments
    /// * `ox/oy/oz`  — Ray origin (world space).
    /// * `dx/dy/dz`  — Ray direction. Takes any length but zero, only its direction counts.
    /// * `max_dist`  — Maximum travel distance in metres.
    /// * `layers`    — Not read: a query is in no group.
    /// * `mask`      — The groups the query sees.
    /// * `solid`     — If `true`, hitting the interior of a solid shape counts.
    /// * `ignore`    — Entity slot whose body is skipped; `u32::MAX` skips nothing.
    ///
    /// # Returns
    /// A `Vec<f32>` of 9 elements on hit, or a single `[0.0]` on miss:
    /// `[hit(1.0), entity_index, distance, nx, ny, nz, px, py, pz]`
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn cast_ray(
        &self,
        ox: f32,
        oy: f32,
        oz: f32,
        dx: f32,
        dy: f32,
        dz: f32,
        max_dist: f32,
        layers: u32,
        mask: u32,
        solid: bool,
        ignore: u32,
    ) -> Vec<f32> {
        let ray = Ray::new(Vector::new(ox, oy, oz), unit_direction(dx, dy, dz));
        let filter = self.make_query_filter(layers, mask, ignore);
        let pipeline = self.query_pipeline(filter);
        let Some((ch, intersection)) = pipeline.cast_ray_and_get_normal(&ray, max_dist, solid)
        else {
            return vec![0.0];
        };
        let entity_index = self
            .collider_set
            .get(ch)
            .map(|c| unpack_user_data(c.user_data).0)
            .unwrap_or(u32::MAX);
        let hit_point = ray.point_at(intersection.time_of_impact);
        vec![
            1.0,
            entity_index as f32,
            intersection.time_of_impact,
            intersection.normal.x,
            intersection.normal.y,
            intersection.normal.z,
            hit_point.x,
            hit_point.y,
            hit_point.z,
        ]
    }

    /// Cast a shape along a direction and return the first collision.
    ///
    /// # Arguments
    /// * `pos_x/y/z`       — Shape origin.
    /// * `rot_x/y/z/w`     — Shape orientation (unit quaternion).
    /// * `dir_x/y/z`       — Cast direction. Takes any length but zero, only its direction counts.
    /// * `shape_type`      — Shape encoding type (0=box, 1=ball, 2=capsule).
    /// * `p0/p1/p2`        — Shape parameters.
    /// * `max_dist`        — Maximum travel distance in metres.
    /// * `layers` / `mask` — `mask` holds the groups the query sees; `layers` is not read.
    /// * `ignore`          — Entity slot whose body is skipped; `u32::MAX` skips nothing.
    ///
    /// # Returns
    /// 15 floats on hit:
    /// `[hit, entity, toi, nx,ny,nz, w1x,w1y,w1z, w1x,w1y,w1z, w2x,w2y,w2z]`
    /// Single `[0.0]` on miss.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn cast_shape(
        &self,
        pos_x: f32,
        pos_y: f32,
        pos_z: f32,
        rot_x: f32,
        rot_y: f32,
        rot_z: f32,
        rot_w: f32,
        dir_x: f32,
        dir_y: f32,
        dir_z: f32,
        shape_type: u32,
        p0: f32,
        p1: f32,
        p2: f32,
        max_dist: f32,
        layers: u32,
        mask: u32,
        ignore: u32,
    ) -> Vec<f32> {
        let shape = Self::decode_shape(shape_type, p0, p1, p2);
        let iso = Pose::from_parts(
            Vector::new(pos_x, pos_y, pos_z),
            Rotation::from_xyzw(rot_x, rot_y, rot_z, rot_w).normalize(),
        );
        let dir = unit_direction(dir_x, dir_y, dir_z);
        let filter = self.make_query_filter(layers, mask, ignore);
        let opts = ShapeCastOptions {
            max_time_of_impact: max_dist,
            stop_at_penetration: true,
            ..ShapeCastOptions::default()
        };
        let pipeline = self.query_pipeline(filter);
        let Some((ch, hit)) = pipeline.cast_shape(&iso, dir, shape.as_ref(), opts) else {
            return vec![0.0];
        };
        let entity_index = self
            .collider_set
            .get(ch)
            .map(|c| unpack_user_data(c.user_data).0)
            .unwrap_or(u32::MAX);
        vec![
            1.0,
            entity_index as f32,
            hit.time_of_impact,
            hit.normal1.x,
            hit.normal1.y,
            hit.normal1.z,
            hit.witness1.x,
            hit.witness1.y,
            hit.witness1.z,
            hit.witness1.x,
            hit.witness1.y,
            hit.witness1.z,
            hit.witness2.x,
            hit.witness2.y,
            hit.witness2.z,
        ]
    }

    /// Find all colliders overlapping a shape, writing entity indices into `out`.
    ///
    /// # Arguments
    /// * `pos_x/y/z`   — Shape origin.
    /// * `rot_x/y/z/w` — Shape orientation (unit quaternion).
    /// * `shape_type` / `p0/p1/p2` — Shape encoding.
    /// * `layers` / `mask` — `mask` holds the groups the query sees; `layers` is not read.
    /// * `out`         - Destination for entity indices. Its length is the result cap.
    /// * `ignore`      - Entity slot whose body is skipped; `u32::MAX` skips nothing.
    ///
    /// # Returns
    /// Number of overlapping entities written to `out`.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn overlap_shape(
        &self,
        pos_x: f32,
        pos_y: f32,
        pos_z: f32,
        rot_x: f32,
        rot_y: f32,
        rot_z: f32,
        rot_w: f32,
        shape_type: u32,
        p0: f32,
        p1: f32,
        p2: f32,
        layers: u32,
        mask: u32,
        out: &mut [u32],
        ignore: u32,
    ) -> u32 {
        let shape = Self::decode_shape(shape_type, p0, p1, p2);
        let iso = Pose::from_parts(
            Vector::new(pos_x, pos_y, pos_z),
            Rotation::from_xyzw(rot_x, rot_y, rot_z, rot_w).normalize(),
        );
        let filter = self.make_query_filter(layers, mask, ignore);
        let mut count: u32 = 0;
        let pipeline = self.query_pipeline(filter);
        for (_, collider) in pipeline.intersect_shape(iso, shape.as_ref()) {
            let Some(slot) = out.get_mut(count as usize) else {
                break;
            };
            *slot = unpack_user_data(collider.user_data).0;
            count += 1;
        }
        count
    }

    /// Project a world-space point onto the nearest collider.
    ///
    /// Query points outside [`MAX_WORLD_EXTENT`] are refused. `trimesh_builder` refuses each
    /// vertex above `1e9`. `decoded_mesh_is_valid` applies that cap on the `load_bvh_collider`
    /// path. The query passes `f32::MAX` so the nearest collider is returned at any distance.
    ///
    /// # Arguments
    /// * `px/py/pz`        — Point to project.
    /// * `layers` / `mask` — `mask` holds the groups the query sees; `layers` is not read.
    /// * `solid`           — If `true`, points inside solid shapes project to themselves.
    ///
    /// # Returns
    /// 6 floats on hit: `[hit(1.0), entity_index, proj_x, proj_y, proj_z, is_inside(0/1)]`
    /// Single `[0.0]` on miss.
    pub fn project_point(
        &self,
        px: f32,
        py: f32,
        pz: f32,
        layers: u32,
        mask: u32,
        solid: bool,
    ) -> Vec<f32> {
        let filter = self.make_query_filter(layers, mask, u32::MAX);
        let pipeline = self.query_pipeline(filter);
        let Some((ch, proj)) = pipeline.project_point(Vector::new(px, py, pz), f32::MAX, solid)
        else {
            return vec![0.0];
        };
        let entity_index = self
            .collider_set
            .get(ch)
            .map(|c| unpack_user_data(c.user_data).0)
            .unwrap_or(u32::MAX);
        vec![
            1.0,
            entity_index as f32,
            proj.point.x,
            proj.point.y,
            proj.point.z,
            if proj.is_inside { 1.0 } else { 0.0 },
        ]
    }
}

#[cfg(test)]
mod tests {
    use super::unit_direction;

    #[test]
    fn unit_directions_keep_their_bits() {
        let mut changed = Vec::new();
        let mut seen = 0;
        for x in -10..=10_i16 {
            for y in -10..=10_i16 {
                for z in -10..=10_i16 {
                    let wide = [x, y, z].map(f64::from);
                    let length = wide.iter().map(|c| c * c).sum::<f64>().sqrt();
                    if length == 0.0 {
                        continue;
                    }
                    // Normalised in `f64` then rounded, as JavaScript hands it over.
                    let [a, b, c] = wide.map(|v| (v / length) as f32);
                    let out = unit_direction(a, b, c);
                    seen += 1;
                    if [out.x, out.y, out.z].map(f32::to_bits) != [a, b, c].map(f32::to_bits) {
                        changed.push([x, y, z]);
                    }
                }
            }
        }
        assert_eq!(seen, 9260);
        assert_eq!(changed, Vec::<[i16; 3]>::new());
    }
}
