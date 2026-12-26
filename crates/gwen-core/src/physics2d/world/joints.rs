use super::queries::{reject_query_coordinate, unit_direction};
use super::*;

/// The damping of a velocity motor, per second: under a load of acceleration `a`, it stays
/// `a / gain` short of its speed (a 0.1 m/s lift: 0.090 at 1e3). `max_force` bounds the push.
const VELOCITY_GAIN: f32 = 1.0e6;
const USER_OFF: u128 = 1 << 32; // In `user_data`, over the id: the game disabled the joint.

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
        data.enabled = state_of(&self.rigid_body_set, data.user_data, [a, b]);
        self.impulse_joint_set.insert(a, b, data, true);
        Ok(())
    }

    /// Changes joint `id`; the next step turns it on or off. `false` when it is gone.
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
            let same = joint.data.user_data & !USER_OFF == u128::from(id);
            same.then_some((handle, joint.data))
        });
        let Some((handle, before)) = found else {
            return Ok(false);
        };
        let mut data = before;
        match change {
            0 => return Ok(self.impulse_joint_set.remove(handle, true).is_some()),
            1 => data.user_data &= !USER_OFF,
            2 => data.user_data |= USER_OFF,
            _ => drive(&mut data, change == 3, words)?,
        }
        if let Some(joint) = self.impulse_joint_set.get_mut(handle, data != before) {
            joint.data = data;
        }
        Ok(true)
    }

    /// Before a step: Rapier would turn a joint on when one body thaws, the other still frozen,
    /// and would let a slow driven body sleep.
    pub(crate) fn prepare_joints(&mut self) {
        loop {
            let bodies = &self.rigid_body_set;
            let stale = self.impulse_joint_set.iter().find_map(|(handle, joint)| {
                let ends = [joint.body1(), joint.body2()];
                let state = state_of(bodies, joint.data.user_data, ends);
                (state != joint.data.enabled).then_some((handle, state))
            });
            let Some((handle, state)) = stale else { break };
            if let Some(joint) = self.impulse_joint_set.get_mut(handle, true) {
                joint.data.enabled = state;
            }
        }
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
}

/// Off while the game disabled it, or a body of it is frozen.
fn state_of(bodies: &RigidBodySet, user_data: u128, ends: [RigidBodyHandle; 2]) -> JointEnabled {
    let off = |handle| bodies.get(handle).is_some_and(|body| !body.is_enabled());
    if user_data & USER_OFF != 0 || ends.into_iter().any(off) {
        JointEnabled::Disabled
    } else {
        JointEnabled::Enabled
    }
}

fn refused(field: &'static str, value: f32) -> Physics2DError {
    Physics2DError::InvalidQuery { field, value }
}

fn reject_size(field: &'static str, value: f32) -> Result<(), Physics2DError> {
    reject_query_coordinate(field, value)?;
    let size = (value >= 0.0).then_some(());
    size.ok_or_else(|| refused(field, value))
}

/// Limits are query numbers, but for the infinite side that means no limit.
fn reject_limits(min: f32, max: f32) -> Result<(), Physics2DError> {
    if min != -f32::INFINITY {
        reject_query_coordinate("min", min)?;
    }
    if max != f32::INFINITY {
        reject_query_coordinate("max", max)?;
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

/// Only a revolute and a prismatic have a motor: a spring is one for Rapier, and keeps its own.
fn motor_axis(data: &GenericJoint) -> Option<JointAxis> {
    match data.locked_axes {
        JointAxesMask::LOCKED_REVOLUTE_AXES => Some(JointAxis::AngX),
        JointAxesMask::LOCKED_PRISMATIC_AXES => Some(JointAxis::LinX),
        _ => None,
    }
}

/// A motor speed, or a motor position. The numbers are checked for a joint of any kind.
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
