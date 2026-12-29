/** The implementation of the contract `visual`, with a module state. */
const written = [];

export function write(value) {
  written.push(value);
}

export const read = () => written.join();
