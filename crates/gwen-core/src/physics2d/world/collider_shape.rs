//! A new shape for one collider, and the step that computes its contacts anew.

use super::colliders::check_capsule;
use super::*;
use crate::physics2d::error::InvalidColliderReason;
use rapier2d::math::{Pose, Real};
use rapier2d::parry::query::details::{
    ContactManifoldsWorkspace, NormalConstraints, ShapeCastOptions,
};
use rapier2d::parry::query::{
    ClosestPoints, Contact, ContactManifold, DefaultQueryDispatcher, NonlinearRigidMotion,
    PersistentQueryDispatcher, QueryDispatcher, ShapeCastHit, ShapeDistance, ShapeIntersection,
    Unsupported,
};
use rapier2d::parry::shape::Shape;

const BOX: u32 = 0;
const BALL: u32 = 1;
const CAPSULE: u32 = 2;

/// The shape of `kind`, `a` and `b`, held by value: a query builds it on the stack.
pub(super) enum KindShape {
    Box(Cuboid),
    Ball(Ball),
    Capsule(Capsule),
}

impl KindShape {
    /// `kind` 0 is a box of half width `a` and half height `b`, 1 a ball of radius `a`, 2 a
    /// capsule of radius `a` and half height `b`. Refuses another kind, then a bad size.
    pub(super) fn new(kind: u32, a: f32, b: f32) -> Result<Self, Physics2DError> {
        if kind > CAPSULE {
            let reason = InvalidColliderReason::UnknownShapeKind;
            return Err(Physics2DError::InvalidCollider { reason });
        }
        // A ball does not read `b`. The sizes have the bounds of a capsule.
        let read_b = if kind == BALL { 0.0 } else { b };
        check_capsule(a, read_b, &ColliderOptions::default())?;
        Ok(match kind {
            BOX => Self::Box(Cuboid::new(Vector::new(a, b))),
            BALL => Self::Ball(Ball::new(a)),
            _ => Self::Capsule(Capsule::new_y(b, a)),
        })
    }

    pub(super) fn as_shape(&self) -> &dyn Shape {
        match self {
            Self::Box(shape) => shape,
            Self::Ball(shape) => shape,
            Self::Capsule(shape) => shape,
        }
    }
}

impl PhysicsWorld {
    /// Gives the first collider `collider_id` of `slot` a new shape: `kind` 0 is a box of half
    /// width `a` and half height `b`, 1 a ball of radius `a`, 2 a capsule of radius `a` and half
    /// height `b`. The kind and the sizes are checked before the lookup.
    pub fn set_collider_shape(
        &mut self,
        slot: u32,
        collider_id: u32,
        kind: u32,
        a: f32,
        b: f32,
    ) -> Result<(), Physics2DError> {
        let shape = match KindShape::new(kind, a, b)? {
            KindShape::Box(shape) => SharedShape::new(shape),
            KindShape::Ball(shape) => SharedShape::new(shape),
            KindShape::Capsule(shape) => SharedShape::new(shape),
        };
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
