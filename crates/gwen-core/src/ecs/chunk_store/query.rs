use super::*;

impl ChunkStore {
    /// Records a query. An empty list is [`CoreError::QueryInvalid`] and stores nothing.
    ///
    /// An unregistered type id is [`CoreError::ComponentLayoutInvalid`] and stores nothing.
    pub fn register_query(&mut self, type_ids: &[u32]) -> Result<u32, CoreError> {
        if type_ids.is_empty() {
            return Err(CoreError::QueryInvalid { query: 0 });
        }
        let mut viewable = Vec::new();
        for &type_id in type_ids {
            let Some(layout) = self.live_layout(type_id) else {
                return Err(layout_error(type_id, LAYOUT_REASON_UNREGISTERED_TYPE));
            };
            for (offset, lane) in layout.lanes.iter().enumerate() {
                if lane.0 > 4 {
                    continue;
                }
                let Ok(offset) = u16::try_from(offset) else {
                    continue;
                };
                viewable.push((type_id, offset));
            }
        }
        let query = StoreQuery {
            types: type_ids.to_vec(),
            viewable,
            matched: Vec::new(),
            lane_at: Vec::new(),
            scratch: Vec::new(),
            table: Vec::new(),
        };
        if let Some(id) = self.free_queries.pop() {
            let Some(slot) = self.queries.get_mut(id as usize) else {
                return Err(CoreError::QueryInvalid { query: id });
            };
            *slot = Some(query);
            return Ok(id);
        }
        let Ok(id) = u32::try_from(self.queries.len()) else {
            return Err(CoreError::QueryInvalid { query: 0 });
        };
        self.queries.push(Some(query));
        Ok(id)
    }

    /// Drops a query. An unknown handle does nothing.
    pub fn release_query(&mut self, query: u32) {
        let Some(slot) = self.queries.get_mut(query as usize) else {
            return;
        };
        if slot.is_none() {
            return;
        }
        *slot = None;
        self.free_queries.push(query);
    }

    /// Words of the last `query_chunks` fill. `None` when the handle is unknown.
    pub fn query_table(&self, query: u32) -> Option<&[u32]> {
        self.queries
            .get(query as usize)?
            .as_ref()
            .map(|query| query.table.as_slice())
    }

    /// Fills the query table and returns its address as `u32`.
    ///
    /// On a 64-bit host the address does not fit, and the word is 0. The table
    /// is still readable from [`ChunkStore::query_table`]. wasm32 stores the
    /// real address. Awake changes bump the storage generation, so each call
    /// rebuilds the table. A same-generation call fills the buffer again.
    pub fn query_chunks(&mut self, query: u32) -> Result<u32, CoreError> {
        self.fill_query(query)?;
        let ptr = self
            .query_table(query)
            .map(|table| table.as_ptr() as usize)
            .unwrap_or(0);
        Ok(u32::try_from(ptr).unwrap_or(0))
    }

    fn fill_query(&mut self, query_id: u32) -> Result<(), CoreError> {
        let Ok(index) = usize::try_from(query_id) else {
            return Err(CoreError::QueryInvalid { query: query_id });
        };
        let exists = self.queries.get(index).is_some_and(|slot| slot.is_some());
        if !exists {
            return Err(CoreError::QueryInvalid { query: query_id });
        }
        let mut query = match self.queries.get_mut(index).and_then(|slot| slot.take()) {
            Some(query) => query,
            None => return Err(CoreError::QueryInvalid { query: query_id }),
        };
        if let Err(err) = self.rebuild_query(&mut query) {
            if let Some(slot) = self.queries.get_mut(index) {
                *slot = Some(query);
            }
            return Err(err);
        }
        if let Some(slot) = self.queries.get_mut(index) {
            *slot = Some(query);
        }
        Ok(())
    }

    fn rebuild_query(&mut self, query: &mut StoreQuery) -> Result<(), CoreError> {
        query.matched.clear();
        query.lane_at.clear();
        query.table.clear();
        let view_count = query.viewable.len();
        let arch_count = self.archetypes.len();
        for arch_index in 0..arch_count {
            if !self.arch_has_types(arch_index, &query.types) {
                continue;
            }
            let lane_start = query.lane_at.len();
            let mut lanes_ok = true;
            for cursor in 0..view_count {
                let Some((type_id, offset)) = query.viewable.get(cursor).copied() else {
                    lanes_ok = false;
                    break;
                };
                let Some((start, _)) = self.lane_range(arch_index, type_id) else {
                    lanes_ok = false;
                    break;
                };
                let lane = start.saturating_add(usize::from(offset));
                let Ok(word) = u16::try_from(lane) else {
                    lanes_ok = false;
                    break;
                };
                query.lane_at.push(word);
            }
            if !lanes_ok {
                query.lane_at.truncate(lane_start);
                continue;
            }
            let Some(arch_id) = self.archetypes.get(arch_index).map(|arch| arch.id) else {
                query.lane_at.truncate(lane_start);
                continue;
            };
            query.matched.push(arch_id);
        }
        let stride = 4usize.saturating_add(view_count);
        let Ok(stride_word) = u32::try_from(stride) else {
            return Ok(());
        };
        query
            .table
            .extend_from_slice(&[0, self.generation, stride_word, 0]);
        let matched = query.matched.len();
        let mut chunk_count = 0u32;
        let mut awake_total = 0u32;
        for cursor in 0..matched {
            let Some(arch_id) = query.matched.get(cursor).copied() else {
                continue;
            };
            query.scratch.clear();
            if let Some(arch) = self.archetypes.get(arch_id as usize) {
                query.scratch.extend_from_slice(&arch.chunks);
            }
            let chunks = query.scratch.len();
            for chunk_cursor in 0..chunks {
                let Some(chunk_id) = query.scratch.get(chunk_cursor).copied() else {
                    continue;
                };
                let awake = self.listed_awake(chunk_id)?;
                if awake == 0 {
                    continue;
                }
                let awake_word = u32::from(awake);
                let index_ptr = self.entity_index_ptr(chunk_id).unwrap_or(0);
                let generation_ptr = self.entity_generation_ptr(chunk_id).unwrap_or(0);
                query.table.push(chunk_id);
                query.table.push(awake_word);
                query.table.push(ptr_word(index_ptr));
                query.table.push(ptr_word(generation_ptr));
                let base = cursor.saturating_mul(view_count);
                for lane_cursor in 0..view_count {
                    let lane = usize::from(
                        query
                            .lane_at
                            .get(base.saturating_add(lane_cursor))
                            .copied()
                            .unwrap_or(0),
                    );
                    let ptr = self.lane_ptr(chunk_id, lane).unwrap_or(0);
                    query.table.push(ptr_word(ptr));
                }
                chunk_count = chunk_count.saturating_add(1);
                awake_total = awake_total.saturating_add(awake_word);
            }
        }
        if let Some(slot) = query.table.get_mut(0) {
            *slot = chunk_count;
        }
        if let Some(slot) = query.table.get_mut(3) {
            *slot = awake_total;
        }
        Ok(())
    }

    pub(super) fn arch_has_types(&self, arch: usize, types: &[u32]) -> bool {
        types.iter().all(|type_id| self.arch_has(arch, *type_id))
    }
}
