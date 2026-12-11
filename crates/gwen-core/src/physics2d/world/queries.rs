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

fn reject_query_coordinate(field: &'static str, value: f32) -> Result<(), Physics2DError> {
    if !value.is_finite() {
        return Err(Physics2DError::InvalidQuery { field, value });
    }
    if value.abs() > MAX_WORLD_EXTENT {
        return Err(Physics2DError::InvalidQuery { field, value });
    }
    Ok(())
}
