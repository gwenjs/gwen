use super::collider_setters::active_collision_types;
use super::mass::mass_bits;
use super::tilemap_seam::{CHUNK_BODY, FLUSH};
use super::*;
use crate::physics2d::error::InvalidColliderReason;

impl PhysicsWorld {
    /// Adds a box collider to an existing rigid body.
    pub fn add_box_collider(
        &mut self,
        body_handle_raw: u32,
        hw: f32,
        hh: f32,
        opts: ColliderOptions,
    ) -> Result<(), Physics2DError> {
        let opts = self.on_body(body_handle_raw, opts);
        let Some(handle) = self.handle_by_raw.get(&body_handle_raw).copied() else {
            return Err(Physics2DError::StaleBodyHandle {
                handle: body_handle_raw,
            });
        };
        let entity_index = self
            .body_to_entity
            .get(&handle)
            .copied()
            .unwrap_or(u32::MAX);
        let groups = rapier2d::geometry::Group::from_bits_truncate(opts.groups.membership);
        let filter = rapier2d::geometry::Group::from_bits_truncate(opts.groups.filter);
        let body = self.rigid_body_set.get(handle);
        let chunk = body.is_some_and(|b| b.user_data == CHUNK_BODY);
        let density = opts.density / (self.length_unit * self.length_unit);
        let user_data =
            pack_collider_user_data(entity_index, opts.collider_id) | mass_bits(&opts, density);
        let builder = ColliderBuilder::cuboid(hw, hh)
            .translation(Vector::new(opts.offset_x, opts.offset_y))
            .restitution(opts.material.restitution)
            .friction(opts.material.friction)
            .density(density)
            .sensor(opts.is_sensor)
            .active_collision_types(active_collision_types(opts.is_sensor))
            .collision_groups(rapier2d::geometry::InteractionGroups::new(
                groups,
                filter,
                InteractionTestMode::And,
            ))
            .user_data(user_data)
            .active_events(ActiveEvents::COLLISION_EVENTS)
            .active_hooks(if opts.is_one_way || chunk {
                ActiveHooks::MODIFY_SOLVER_CONTACTS
            } else {
                ActiveHooks::empty()
            });
        let collider = builder.build();
        let body_handle = handle;
        let handle =
            self.collider_set
                .insert_with_parent(collider, body_handle, &mut self.rigid_body_set);
        self.recount_mass(body_handle);
        if opts.is_one_way {
            self.one_way_colliders.insert(handle);
        } else if chunk {
            if let Some(added) = self.collider_set.get(handle) {
                let place = added.compute_aabb().loosened(FLUSH * self.length_unit);
                self.chunk_boxes.insert(handle, place);
            }
        }
        Ok(())
    }

    /// Adds a ball collider to an existing rigid body.
    pub fn add_ball_collider(
        &mut self,
        body_handle_raw: u32,
        radius: f32,
        opts: ColliderOptions,
    ) -> Result<(), Physics2DError> {
        let opts = self.on_body(body_handle_raw, opts);
        self.insert_collider(body_handle_raw, ColliderBuilder::ball(radius), opts)
    }

    /// Adds a capsule along Y: `half_height` is the half length of the shaft.
    ///
    /// The numbers are checked before the handle. A refusal adds nothing.
    pub fn add_capsule_collider(
        &mut self,
        body_handle_raw: u32,
        radius: f32,
        half_height: f32,
        opts: ColliderOptions,
    ) -> Result<(), Physics2DError> {
        check_capsule(radius, half_height, &opts)?;
        let shape = ColliderBuilder::capsule_y(half_height, radius);
        let opts = self.on_body(body_handle_raw, opts);
        self.insert_collider(body_handle_raw, shape, opts)
    }

    /// Removes one collider with `collider_id` from the body of `slot`. The body stays.
    ///
    /// Several colliders with the same id: one is removed per call. A collider added without
    /// an id (`u32::MAX`) is never found.
    pub fn remove_collider(&mut self, slot: u32, collider_id: u32) -> Result<(), Physics2DError> {
        let handle = self.find_collider(slot, collider_id)?;
        self.one_way_colliders.remove(&handle);
        self.chunk_boxes.remove(handle);
        let gone = self.collider_set.remove(
            handle,
            &mut self.island_manager,
            &mut self.rigid_body_set,
            &mut self.soft_bodies,
            true,
        );
        if let Some(gone) = gone {
            self.collision_events.removed.insert(handle, gone.user_data);
        }
        if let Some(&body) = self.entity_to_body.get(&slot) {
            self.recount_mass(body);
        }
        Ok(())
    }

    /// The first collider `collider_id` of the body of `slot`. `u32::MAX` is never found.
    pub(super) fn find_collider(
        &self,
        slot: u32,
        collider_id: u32,
    ) -> Result<ColliderHandle, Physics2DError> {
        let Some(body) = self
            .entity_to_body
            .get(&slot)
            .and_then(|&handle| self.rigid_body_set.get(handle))
        else {
            return Err(Physics2DError::BodyNotFound { slot });
        };
        body.colliders()
            .iter()
            .copied()
            .find(|&handle| {
                self.collider_set.get(handle).is_some_and(|collider| {
                    unpack_collider_user_data(collider.user_data).1 == Some(collider_id)
                })
            })
            .ok_or(Physics2DError::ColliderNotFound { slot, collider_id })
    }

    /// Builds `shape` with `opts` on the body of the raw handle.
    pub(super) fn insert_collider(
        &mut self,
        body_handle_raw: u32,
        shape: ColliderBuilder,
        opts: ColliderOptions,
    ) -> Result<(), Physics2DError> {
        let Some(handle) = self.handle_by_raw.get(&body_handle_raw).copied() else {
            return Err(Physics2DError::StaleBodyHandle {
                handle: body_handle_raw,
            });
        };
        let entity_index = self
            .body_to_entity
            .get(&handle)
            .copied()
            .unwrap_or(u32::MAX);
        let groups = rapier2d::geometry::Group::from_bits_truncate(opts.groups.membership);
        let filter = rapier2d::geometry::Group::from_bits_truncate(opts.groups.filter);
        let density = opts.density / (self.length_unit * self.length_unit);
        let user_data =
            pack_collider_user_data(entity_index, opts.collider_id) | mass_bits(&opts, density);
        // A one-way platform and the joints of a polyline change the contacts of the solver.
        let hooked = opts.is_one_way || shape.shape.as_polyline().is_some();
        let builder = shape
            .translation(Vector::new(opts.offset_x, opts.offset_y))
            .restitution(opts.material.restitution)
            .friction(opts.material.friction)
            .density(density)
            .sensor(opts.is_sensor)
            .active_collision_types(active_collision_types(opts.is_sensor))
            .collision_groups(rapier2d::geometry::InteractionGroups::new(
                groups,
                filter,
                InteractionTestMode::And,
            ))
            .user_data(user_data)
            .active_events(ActiveEvents::COLLISION_EVENTS)
            .active_hooks(if hooked {
                ActiveHooks::MODIFY_SOLVER_CONTACTS
            } else {
                ActiveHooks::empty()
            });
        let collider = builder.build();
        let collider_handle =
            self.collider_set
                .insert_with_parent(collider, handle, &mut self.rigid_body_set);
        self.recount_mass(handle);
        if opts.is_one_way {
            self.one_way_colliders.insert(collider_handle);
        }
        Ok(())
    }

    /// Returns sensor state — always `(0, false)` because sensor contact tracking is
    /// implemented in the JavaScript plugin layer (not in Rapier). This stub satisfies
    /// the `physics_get_sensor_state` WASM binding but is never called by the plugin.
    pub fn get_sensor_state(&self, _entity_index: u32, _collider_id: u32) -> (u32, bool) {
        (0, false)
    }

    // ── Tilemap chunk bodies ──────────────────────────────────────────────────

    /// Create a static rigid body for a tilemap chunk and register it by chunk ID.
    ///
    /// Tilemap chunks use pseudo-entity indices derived from their chunk ID
    /// (`(chunk_id | 0x80000000)`) so they never collide with real entity slots.
    /// Colliders are added separately via [`add_box_collider`] using the returned
    /// raw body handle.
    ///
    /// # Parameters
    /// * `chunk_id`      — Unique chunk identifier (fnv1a32 of the chunk key).
    /// * `pseudo_entity` — Pseudo-entity index derived from `chunk_id`.
    /// * `x`, `y`        — World-space origin of the chunk in metres.
    ///
    /// # Returns
    /// The raw body handle to use when attaching colliders.
    /// A chunk id that is already loaded is refused and the first body stays.
    pub fn load_tilemap_chunk_body(
        &mut self,
        chunk_id: u32,
        pseudo_entity: u32,
        x: f32,
        y: f32,
    ) -> Result<u32, Physics2DError> {
        if self.tilemap_chunk_to_entity.contains_key(&chunk_id) {
            return Err(Physics2DError::TilemapChunkAlreadyLoaded);
        }
        let handle_raw =
            self.add_rigid_body(pseudo_entity, x, y, BodyType::Fixed, BodyOptions::default())?;
        self.tilemap_chunk_to_entity.insert(chunk_id, pseudo_entity);
        let added = self.handle_by_raw.get(&handle_raw);
        if let Some(body) = added.and_then(|&handle| self.rigid_body_set.get_mut(handle)) {
            body.user_data = CHUNK_BODY;
        }
        Ok(handle_raw)
    }

    /// Remove the static rigid body associated with a tilemap chunk.
    ///
    /// Removes the body and all attached colliders from the simulation.
    /// Refuses a chunk id that is not loaded, and leaves the map unchanged.
    ///
    /// # Parameters
    /// * `chunk_id` — Unique chunk identifier previously passed to [`load_tilemap_chunk_body`].
    pub fn unload_tilemap_chunk_body(&mut self, chunk_id: u32) -> Result<(), Physics2DError> {
        let Some(pseudo_entity) = self.tilemap_chunk_to_entity.remove(&chunk_id) else {
            return Err(Physics2DError::TilemapChunkNotLoaded);
        };
        self.remove_rigid_body(pseudo_entity);
        Ok(())
    }
}

/// Refuses the numbers of a capsule that Rapier must not see.
pub(super) fn check_capsule(
    radius: f32,
    half_height: f32,
    opts: &ColliderOptions,
) -> Result<(), Physics2DError> {
    let refused = |reason| Err(Physics2DError::InvalidCollider { reason });
    let numbers = [
        radius,
        half_height,
        opts.offset_x,
        opts.offset_y,
        opts.material.friction,
        opts.material.restitution,
        opts.density,
    ];
    if numbers.iter().any(|value| !value.is_finite()) {
        return refused(InvalidColliderReason::NonFinite);
    }
    if radius < 0.0 || half_height < 0.0 || opts.density < 0.0 {
        return refused(InvalidColliderReason::Negative);
    }
    if radius > MAX_WORLD_EXTENT || half_height > MAX_WORLD_EXTENT {
        return refused(InvalidColliderReason::TooLarge);
    }
    Ok(())
}
