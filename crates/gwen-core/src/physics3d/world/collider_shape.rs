//! A new shape for one collider, and the step that computes its contacts anew.

use super::shapes::primitive_shape;
use super::*;
use rapier3d::math::{Pose, Real};
use rapier3d::parry::query::details::{
    ContactManifoldsWorkspace, NormalConstraints, ShapeCastOptions,
};
use rapier3d::parry::query::{
    ClosestPoints, Contact, ContactManifold, DefaultQueryDispatcher, NonlinearRigidMotion,
    PersistentQueryDispatcher, QueryDispatcher, ShapeCastHit, ShapeDistance, ShapeIntersection,
    Unsupported,
};
use rapier3d::parry::shape::Shape;

impl PhysicsWorld3D {
    /// Gives collider `collider_id` of `slot` a new shape: `kind` 0 is a box of half extents `a`,
    /// `b`, `c`, 1 a ball of radius `a`, 2 a capsule along Y of radius `a` and half height `b`.
    ///
    /// # Errors
    /// [`Physics3DError::InvalidCollider`] for an unknown kind or a refused size, checked before
    /// the lookup, then [`Physics3DError::ColliderNotFound`].
    pub fn set_collider_shape(
        &mut self,
        slot: u32,
        collider_id: u32,
        kind: u32,
        a: f32,
        b: f32,
        c: f32,
    ) -> Result<(), Physics3DError> {
        let shape = primitive_shape(kind, [a, b, c])?;
        let collider = self.collider_mut(slot, collider_id)?;
        collider.set_shape(shape);
        if let Some(body) = collider.parent() {
            self.recount_mass(body);
        }
        // Rapier keeps the contact points of the old shape: the next step drops them all.
        self.narrow_phase
            .set_query_dispatcher(DropContactPoints.chain(DefaultQueryDispatcher));
        self.stale_contacts = true;
        Ok(())
    }

    /// Puts the default dispatcher back after the step that followed a shape change.
    pub(super) fn restore_query_dispatcher(&mut self) {
        if std::mem::take(&mut self.stale_contacts) {
            self.narrow_phase
                .set_query_dispatcher(DefaultQueryDispatcher);
        }
    }
}

/// Empties the points of each manifold, then leaves every query to the next dispatcher.
struct DropContactPoints;

impl<M, C> PersistentQueryDispatcher<M, C> for DropContactPoints {
    fn contact_manifolds(
        &self,
        _: &Pose,
        _: &dyn Shape,
        _: &dyn Shape,
        _: Real,
        manifolds: &mut Vec<ContactManifold<M, C>>,
        _: &mut Option<ContactManifoldsWorkspace>,
    ) -> Result<(), Unsupported> {
        for manifold in manifolds {
            manifold.points.clear();
        }
        Err(Unsupported)
    }

    fn contact_manifold_convex_convex(
        &self,
        _: &Pose,
        _: &dyn Shape,
        _: &dyn Shape,
        _: Option<&dyn NormalConstraints>,
        _: Option<&dyn NormalConstraints>,
        _: Real,
        _: &mut ContactManifold<M, C>,
    ) -> Result<(), Unsupported> {
        Err(Unsupported)
    }
}

/// Writes queries that answer `Unsupported`, so the chain asks the next dispatcher.
macro_rules! unsupported {
    ($($name:ident($($arg:ty),*) -> $out:ty;)*) => {
        $(fn $name(&self, $(_: $arg),*) -> Result<$out, Unsupported> {
            Err(Unsupported)
        })*
    };
}
pub(super) use unsupported;

impl QueryDispatcher for DropContactPoints {
    unsupported! {
        intersection_test(&Pose, &dyn Shape, &dyn Shape) -> ShapeIntersection;
        distance(&Pose, &dyn Shape, &dyn Shape) -> ShapeDistance;
        contact(&Pose, &dyn Shape, &dyn Shape, Real) -> Option<Contact>;
        closest_points(&Pose, &dyn Shape, &dyn Shape, Real) -> ClosestPoints;
        cast_shapes(&Pose, Vector, &dyn Shape, &dyn Shape, ShapeCastOptions) -> Option<ShapeCastHit>;
        cast_shapes_nonlinear(
            &NonlinearRigidMotion, &dyn Shape, &NonlinearRigidMotion, &dyn Shape, Real, Real, bool
        ) -> Option<ShapeCastHit>;
    }
}
