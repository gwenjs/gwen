import type * as Root from "../../src/index";

type _AbsentKey<T, K extends PropertyKey> = K extends keyof T ? 0 : 1;
type _RemovedMembers = [
  _AbsentKey<Root.GwenEngine, "wasmBridge">,
  _AbsentKey<Root.EngineFramePhaseMs, "physics">,
];
const _removedMembers: _RemovedMembers = [1, 1];
void _removedMembers;
