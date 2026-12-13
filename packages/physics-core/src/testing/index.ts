/**
 * @file Testing utilities for physics adapter authors.
 *
 * Import from `@gwenjs/physics-core/testing` in a test suite.
 * No semver guarantee. Do not import this from production code.
 *
 * @example
 * ```ts
 * import { createSensorTracker } from '@gwenjs/physics-core/testing'
 *
 * const tracker = createSensorTracker()
 * tracker.apply(entityId, sensorId, true)
 * tracker.sensors.read(entityId, sensorId) // { contactCount: 1, isActive: true }
 * ```
 */
export { createSensorTracker } from "../sensor-tracker.js";
export type { PhysicsSensorTracker, SensorTracker } from "../sensor-tracker.js";
