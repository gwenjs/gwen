export type {
  WasmInstanceMode,
  AutoFallback,
  WasmInstanceProvider,
  WeakHandle,
  SharedBridgePoison,
} from "../bridge/wasm-instance-provider.js";
export {
  sharedProvider,
  isolatedProvider,
  claimAutoFallback,
  resetAutoFallbackLog,
  autoProvider,
  weakHandle,
  registerSharedBridge,
  unregisterSharedBridge,
  poisonInstance,
} from "../bridge/wasm-instance-provider.js";
