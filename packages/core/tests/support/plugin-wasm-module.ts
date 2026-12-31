/**
 * A `definePlugin` plugin that loads a WASM module in `setup`, with the calls of the
 * custom-plugin page. `engine/plugin-wasm-module.test.ts` type-checks this file, then runs it on
 * a real engine.
 */
import { definePlugin } from "@gwenjs/kit/plugin";

const AGENTS_OFFSET = 65_536;
const AGENTS_BYTES = 409_600;
const COMMANDS_OFFSET = AGENTS_OFFSET + AGENTS_BYTES;

interface StepExports extends WebAssembly.Exports {
  step(dt: number): void;
}

/** What TypeScript reads in the module's memory. `read` empties the channel. */
export interface StepReading {
  /** First float of the `agents` region. */
  agent: number | undefined;
  popped: boolean;
  /** The item popped from the channel. */
  command: number[];
  /** The first item at the channel's `byteOffset`, read from the linear memory. */
  stored: number[];
}

export interface StepSession {
  pushed: boolean;
  read(): StepReading;
}

export function createStepPlugin(bytes: BufferSource, ready: (session: StepSession) => void) {
  const StepPlugin = definePlugin(() => ({
    name: "WasmStepPlugin",
    async setup(engine) {
      const handle = await engine.loadWasmModule<StepExports>({
        name: "step",
        bytes,
        memory: {
          regions: [
            { name: "agents", byteOffset: AGENTS_OFFSET, byteLength: AGENTS_BYTES, type: "f32" },
          ],
        },
        channels: [
          {
            name: "commands",
            direction: "ts→wasm",
            capacity: 256,
            itemByteSize: 16,
            byteOffset: COMMANDS_OFFSET,
          },
        ],
        step: (live, dt) => {
          live.exports.step(dt);
        },
      });

      const agents = handle.region("agents");
      agents.f32[0] = 1.0;

      const commands = handle.channel("commands");
      const pushed = commands.push(new Float32Array([1, 0, 0, 0]));

      ready({
        pushed,
        read() {
          const command = new Float32Array(4);
          const popped = commands.pop(command);
          const memory = handle.memory;
          return {
            agent: agents.f32[0],
            popped,
            command: Array.from(command),
            stored: memory ? Array.from(new Float32Array(memory.buffer, COMMANDS_OFFSET, 4)) : [],
          };
        },
      });
    },
  }));
  return StepPlugin();
}
