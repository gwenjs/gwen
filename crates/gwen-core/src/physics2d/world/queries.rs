use super::*;

impl PhysicsWorld {
    pub fn query_radius(
        &self,
        x: f32,
        y: f32,
        radius: f32,
        membership: u32,
        filter: u32,
    ) -> Vec<u32> {
        self.intersect_shape(
            &Ball::new(radius),
            Pose::translation(x, y),
            membership,
            filter,
        )
    }

    pub fn query_rect(
        &self,
        x: f32,
        y: f32,
        hw: f32,
        hh: f32,
        membership: u32,
        filter: u32,
    ) -> Vec<u32> {
        self.intersect_shape(
            &Cuboid::new(Vector::new(hw, hh)),
            Pose::translation(x, y),
            membership,
            filter,
        )
    }

    pub fn point_query(&self, x: f32, y: f32, membership: u32, filter: u32) -> Vec<u32> {
        let mut results = Vec::new();
        let pipeline = self.query_pipeline(Self::make_query_filter(membership, filter));
        for (_, collider) in pipeline.intersect_point(Vector::new(x, y)) {
            Self::push_entity(collider, &mut results);
        }
        results
    }

    fn intersect_shape(
        &self,
        shape: &dyn Shape,
        pos: Pose,
        membership: u32,
        filter: u32,
    ) -> Vec<u32> {
        let mut results = Vec::new();
        let pipeline = self.query_pipeline(Self::make_query_filter(membership, filter));
        for (_, collider) in pipeline.intersect_shape(pos, shape) {
            Self::push_entity(collider, &mut results);
        }
        results
    }

    /// The closest hit of a ray, as the 7 words of `physics_cast_ray`; `None` on a miss.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub(crate) fn cast_ray(
        &self,
        x: f32,
        y: f32,
        dx: f32,
        dy: f32,
        max_dist: f32,
        groups: u32,
        ignore: u32,
        solid: bool,
    ) -> Result<Option<[u32; 7]>, Physics2DError> {
        Self::reject_point_query(x, y)?;
        let direction = unit_direction(dx, dy)?;
        let reach = cast_reach(max_dist)?;
        let ray = Ray::new(Vector::new(x, y), direction);
        Ok(self.seen_by(groups, ignore, |pipeline| {
            let (handle, hit) = pipeline.cast_ray_and_get_normal(&ray, reach, solid)?;
            let collider = self.collider_set.get(handle)?;
            let distance = hit.time_of_impact;
            if distance > max_dist {
                return None;
            }
            let (mut normal, mut point) = (hit.normal, ray.point_at(distance));
            if distance == 0.0 {
                (normal, point) = (Vector::ZERO, ray.origin);
            } else if normal.dot(point - collider.translation()) < 0.0 {
                // Rapier's normal points inward on a hollow ray that leaves the shape. Every
                // shape here is convex and centred, so an outward normal points from the centre.
                // The origin is not tested: rounding can put it just outside the shape.
                normal = -normal;
            }
            let (slot, id) = unpack_collider_user_data(collider.user_data);
            Some([
                slot,
                id.unwrap_or(COLLIDER_ID_ABSENT),
                distance.to_bits(),
                normal.x.to_bits(),
                normal.y.to_bits(),
                point.x.to_bits(),
                point.y.to_bits(),
            ])
        }))
    }

    /// Runs `query` on the colliders a cast sees: a membership bit in `groups`, enabled with its
    /// body, and not of the body of `ignore`. `u32::MAX` ignores nothing.
    fn seen_by<T>(
        &self,
        groups: u32,
        ignore: u32,
        query: impl FnOnce(&QueryPipeline<'_>) -> T,
    ) -> T {
        // Rapier keeps a body disabled since the last step in its broad phase, and marks its
        // colliders off only at the next one.
        let seen = |_: ColliderHandle, collider: &Collider| {
            collider.collision_groups().memberships.bits() & groups != 0
                && collider.is_enabled()
                && collider
                    .parent()
                    .and_then(|handle| self.rigid_body_set.get(handle))
                    .is_none_or(RigidBody::is_enabled)
        };
        let mut filter = QueryFilter::new().predicate(&seen);
        if ignore != u32::MAX {
            if let Some(&body) = self.entity_to_body.get(&ignore) {
                filter = filter.exclude_rigid_body(body);
            }
        }
        query(&self.query_pipeline(filter))
    }

    fn query_pipeline<'a>(&'a self, filter: QueryFilter<'a>) -> QueryPipeline<'a> {
        self.broad_phase.as_query_pipeline(
            self.narrow_phase.query_dispatcher(),
            &self.rigid_body_set,
            &self.collider_set,
            filter,
        )
    }

    #[inline]
    fn make_query_filter(membership: u32, filter: u32) -> QueryFilter<'static> {
        QueryFilter::new().groups(InteractionGroups::new(
            Group::from_bits_truncate(membership),
            Group::from_bits_truncate(filter),
            InteractionTestMode::And,
        ))
    }

    #[inline]
    fn push_entity(collider: &Collider, results: &mut Vec<u32>) {
        let (idx, _) = unpack_collider_user_data(collider.user_data);
        if idx != u32::MAX {
            results.push(idx);
        }
    }

    /// Refuse a point that is not finite or sits outside [`MAX_WORLD_EXTENT`].
    ///
    /// `x` is checked before `y`. The world is not touched.
    pub fn reject_point_query(x: f32, y: f32) -> Result<(), Physics2DError> {
        reject_query_coordinate("x", x)?;
        reject_query_coordinate("y", y)?;
        Ok(())
    }

    /// Refuse a circle query. Centre first (`x`, then `y`), then `radius`.
    ///
    /// `radius` must be finite, `>= 0`, and `<= `[`MAX_WORLD_EXTENT`].
    pub fn reject_query_radius(x: f32, y: f32, radius: f32) -> Result<(), Physics2DError> {
        reject_query_coordinate("x", x)?;
        reject_query_coordinate("y", y)?;
        if !radius.is_finite() || radius < 0.0 || radius > MAX_WORLD_EXTENT {
            return Err(Physics2DError::InvalidQuery {
                field: "radius",
                value: radius,
            });
        }
        Ok(())
    }

    /// Refuse a rectangle query. Centre first (`x`, then `y`), then `hw`, then `hh`.
    ///
    /// Half-extents must be finite, `>= 0`, and `<= `[`MAX_WORLD_EXTENT`].
    pub fn reject_query_rect(x: f32, y: f32, hw: f32, hh: f32) -> Result<(), Physics2DError> {
        reject_query_coordinate("x", x)?;
        reject_query_coordinate("y", y)?;
        if !hw.is_finite() || hw < 0.0 || hw > MAX_WORLD_EXTENT {
            return Err(Physics2DError::InvalidQuery {
                field: "hw",
                value: hw,
            });
        }
        if !hh.is_finite() || hh < 0.0 || hh > MAX_WORLD_EXTENT {
            return Err(Physics2DError::InvalidQuery {
                field: "hh",
                value: hh,
            });
        }
        Ok(())
    }
}

/// Refuses `max_dist`, then answers how far Rapier looks: past it, because its bound is
/// exclusive and its broad phase rounds. The cast keeps `distance <= max_dist`.
fn cast_reach(max_dist: f32) -> Result<f32, Physics2DError> {
    if !max_dist.is_finite() || max_dist < 0.0 {
        return Err(Physics2DError::InvalidQuery {
            field: "max_dist",
            value: max_dist,
        });
    }
    Ok((max_dist * 2.0 + 1.0).min(f32::MAX))
}

/// The unit vector along `(dx, dy)`, for lengths as small or as large as an `f32` holds.
fn unit_direction(dx: f32, dy: f32) -> Result<Vector, Physics2DError> {
    for (field, value) in [("dx", dx), ("dy", dy)] {
        if !value.is_finite() {
            return Err(Physics2DError::InvalidQuery { field, value });
        }
    }
    let scale = dx.abs().max(dy.abs());
    if scale == 0.0 {
        return Err(Physics2DError::InvalidQuery {
            field: "direction",
            value: scale,
        });
    }
    Ok(Vector::new(dx / scale, dy / scale).normalize())
}

fn reject_query_coordinate(field: &'static str, value: f32) -> Result<(), Physics2DError> {
    if !value.is_finite() {
        return Err(Physics2DError::InvalidQuery { field, value });
    }
    if value.abs() > MAX_WORLD_EXTENT {
        return Err(Physics2DError::InvalidQuery { field, value });
    }
    Ok(())
}
