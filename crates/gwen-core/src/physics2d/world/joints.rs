//! Joints between two bodies. Rapier keeps them and drops them with either body: nothing here
//! holds a joint. The id of a joint is in its `user_data`.

use super::queries::{reject_query_coordinate, unit_direction};
use super::*;

/// The damping of a velocity motor, per second: under a load of acceleration `a`, it stays
/// `a / gain` short of its speed (a 0.1 m/s lift: 0.090 at 1e3). `max_force` bounds the push.
const VELOCITY_GAIN: f32 = 1.0e6;

impl PhysicsWorld {
    /// Adds joint `id`. `words` are the two anchors, then the numbers of `kind`.
    pub(crate) fn add_joint(
        &mut self,
        id: u32,
        kind: u32,
        slot_a: u32,
        slot_b: u32,
        words: [f32; 8],
    ) -> Result<(), Physics2DError> {
        if kind > 4 {
            return Err(refused("kind", kind as f32));
        }
        let body = |slot| {
            let found = self.entity_to_body.get(&slot).copied();
            found.ok_or(Physics2DError::BodyNotFound { slot })
        };
        let (a, b) = (body(slot_a)?, body(slot_b)?);
        if slot_a == slot_b {
            return Err(refused("slot_b", slot_b as f32));
        }
        let mut data = joint_data(kind, words)?;
        data.user_data = u128::from(id);
        data.enabled = self.enabled_between(a, b);
        self.impulse_joint_set.insert(a, b, data, true);
        Ok(())
    }

    /// Changes joint `id`. `false` when it is gone. Wakes its bodies when something changed.
    pub(crate) fn change_joint(
        &mut self,
        id: u32,
        change: u32,
        words: [f32; 3],
    ) -> Result<bool, Physics2DError> {
        if change > 4 {
            return Err(refused("change", change as f32));
        }
        let found = self.impulse_joint_set.iter().find_map(|(handle, joint)| {
            let same = joint.data.user_data == u128::from(id);
            same.then(|| (handle, joint.data, joint.body1(), joint.body2()))
        });
        let Some((handle, before, a, b)) = found else {
            return Ok(false);
        };
        let mut data = before;
        match change {
            0 => return Ok(self.impulse_joint_set.remove(handle, true).is_some()),
            // Not `is_enabled`: a joint of a frozen body is off, and still takes a disable.
            1 if data.enabled == JointEnabled::Disabled => {
                data.enabled = self.enabled_between(a, b);
            }
            1 => {}
            2 => data.set_enabled(false),
            _ => drive(&mut data, change == 3, words)?,
        }
        if let Some(joint) = self.impulse_joint_set.get_mut(handle, data != before) {
            joint.data = data;
        }
        Ok(true)
    }

    /// Rapier puts a slow body to sleep, motor or not: wakes, before a step, the bodies of each
    /// motor that pushes them somewhere.
    pub(crate) fn wake_driven(&mut self) {
        for (_, joint) in self.impulse_joint_set.iter() {
            let data = &joint.data;
            let motor = motor_axis(data).and_then(|axis| data.motor(axis));
            let pushes = motor.is_some_and(|motor| {
                motor.max_force > 0.0 && (motor.target_vel != 0.0 || motor.stiffness > 0.0)
            });
            if pushes && data.is_enabled() {
                for handle in [joint.body1(), joint.body2()] {
                    self.island_manager
                        .wake_up(&mut self.rigid_body_set, handle, true);
                }
            }
        }
    }

    /// The state of a joint that is on: Rapier turns it on again when a frozen body thaws.
    fn enabled_between(&self, a: RigidBodyHandle, b: RigidBodyHandle) -> JointEnabled {
        let bodies = &self.rigid_body_set;
        let off = |handle| bodies.get(handle).is_some_and(|body| !body.is_enabled());
        if off(a) || off(b) {
            JointEnabled::DisabledByAttachedBody
        } else {
            JointEnabled::Enabled
        }
    }
}

fn refused(field: &'static str, value: f32) -> Physics2DError {
    Physics2DError::InvalidQuery { field, value }
}

/// A length, a stiffness, a damping or a force: a query number that is not negative.
fn reject_size(field: &'static str, value: f32) -> Result<(), Physics2DError> {
    reject_query_coordinate(field, value)?;
    let size = (value >= 0.0).then_some(());
    size.ok_or_else(|| refused(field, value))
}

/// Limits are query numbers, but for the infinite side that means no limit.
fn reject_limits(min: f32, max: f32) -> Result<(), Physics2DError> {
    let sides = [("min", min, -f32::INFINITY), ("max", max, f32::INFINITY)];
    for (field, value, _) in sides.into_iter().filter(|(_, value, open)| value != open) {
        reject_query_coordinate(field, value)?;
    }
    if min > max {
        return Err(refused("max", max));
    }
    Ok(())
}

/// A stiffness and a damping of 0 push nothing. Rapier would make such a motor rigid.
fn max_force_of(stiffness: f32, damping: f32) -> f32 {
    if stiffness.max(damping) <= f32::EPSILON {
        0.0
    } else {
        f32::MAX
    }
}

/// The joint of `kind`, its numbers checked in the order of `words`.
fn joint_data(kind: u32, words: [f32; 8]) -> Result<GenericJoint, Physics2DError> {
    let [ax, ay, bx, by, first, second, third, fourth] = words;
    for (field, value) in [("ax", ax), ("ay", ay), ("bx", bx), ("by", by)] {
        reject_query_coordinate(field, value)?;
    }
    let mut data = match kind {
        0 => GenericJoint::new(JointAxesMask::LOCKED_FIXED_AXES),
        1 => {
            reject_limits(first, second)?;
            let mut data = GenericJoint::new(JointAxesMask::LOCKED_REVOLUTE_AXES);
            *data.set_limits(JointAxis::AngX, [first, second])
        }
        2 => {
            reject_query_coordinate("axis_x", first)?;
            reject_query_coordinate("axis_y", second)?;
            let axis = unit_direction(first, second).map_err(|_| refused("axis", 0.0))?;
            reject_limits(third, fourth)?;
            let mut data = GenericJoint::new(JointAxesMask::LOCKED_PRISMATIC_AXES);
            data.set_local_axis1(axis).set_local_axis2(axis);
            data.set_limits(JointAxis::LinX, [third, fourth]);
            data
        }
        3 => {
            reject_size("length", first)?;
            RopeJoint::new(first).data
        }
        _ => {
            reject_size("length", first)?;
            reject_size("stiffness", second)?;
            reject_size("damping", third)?;
            let mut data = SpringJoint::new(first, second, third).data;
            data.set_motor_max_force(JointAxis::LinX, max_force_of(second, third));
            data
        }
    };
    data.set_local_anchor1(Vector::new(ax, ay))
        .set_local_anchor2(Vector::new(bx, by));
    Ok(data)
}

/// The axis a motor drives. Only a revolute and a prismatic have one: a spring is a motor for
/// Rapier, and keeps its numbers.
fn motor_axis(data: &GenericJoint) -> Option<JointAxis> {
    match data.locked_axes {
        JointAxesMask::LOCKED_REVOLUTE_AXES => Some(JointAxis::AngX),
        JointAxesMask::LOCKED_PRISMATIC_AXES => Some(JointAxis::LinX),
        _ => None,
    }
}

/// Sets the motor to a speed (`velocity`, `max_force`), or to a position (`target`, `stiffness`,
/// `damping`). The numbers are checked for a joint of any kind.
fn drive(data: &mut GenericJoint, speed: bool, words: [f32; 3]) -> Result<(), Physics2DError> {
    let axis = motor_axis(data);
    let [mut target, second, third] = words;
    if speed {
        reject_query_coordinate("velocity", target)?;
        reject_size("max_force", second)?;
        if let Some(axis) = axis {
            data.set_motor_velocity(axis, target, VELOCITY_GAIN);
            data.set_motor_max_force(axis, second);
        }
    } else {
        reject_query_coordinate("target", target)?;
        reject_size("stiffness", second)?;
        reject_size("damping", third)?;
        if let Some(axis) = axis {
            // Rapier takes the error of an angle back by one turn at most.
            if axis == JointAxis::AngX {
                target = target.sin().atan2(target.cos());
            }
            data.set_motor_position(axis, target, second, third);
            // Not the maximum of an earlier velocity motor.
            data.set_motor_max_force(axis, max_force_of(second, third));
        }
    }
    Ok(())
}
