mod body;
mod build;
mod character;
mod collider;
mod event;
mod force;
mod joint;
mod kinematic;
mod nav;
mod query;
mod world;

use super::Physics3DError;

/// Map a world call that reports "no such body" with `false` to a typed result.
fn body_found(found: bool, slot: u32) -> Result<bool, Physics3DError> {
    if found {
        Ok(true)
    } else {
        Err(Physics3DError::BodyNotFound { slot })
    }
}

/// Refuse a body kind that is not 0 (fixed), 1 (dynamic) or 2 (kinematic).
fn check_body_kind(kind: u8) -> Result<(), Physics3DError> {
    if kind > 2 {
        return Err(Physics3DError::InvalidBodyKind { kind });
    }
    Ok(())
}
