use super::*;

impl Engine {
    /// Shrink the query result buffer so tests can force
    /// [`CoreError::QueryCapacityExceeded`].
    ///
    /// Not a `#[wasm_bindgen]` export. Production code never resizes this buffer:
    /// its length is `max_entities`, so a normal query cannot exceed it.
    #[doc(hidden)]
    pub fn testing_shrink_query_buffer(&mut self, len: usize) {
        self.query_result_buffer.truncate(len);
    }
}
