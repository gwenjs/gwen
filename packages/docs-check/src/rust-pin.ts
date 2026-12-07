/** One cited Rust fact. `dir` is the path the caller passed, not rewritten. */
export type RustPin = {
  dir: string;
  symbol?: string;
  text?: string;
};

/**
 * `files` are relative to `dir`, `/`-separated, sorted.
 * `count` is the number of matching lines that are not comments.
 */
export type PinResult = {
  files: string[];
  count: number;
};

/** Stub: the red tests assert a real directory search. */
export function findRustPin(_pin: RustPin): PinResult {
  return { files: [], count: 0 };
}

/** Stub: the red tests assert the failure text. */
export function assertRustPin(pin: RustPin): PinResult {
  return findRustPin(pin);
}

/** One `.rs` file. `path` is relative to `dir`, `/`-separated. */
export type RustFile = {
  path: string;
  text: string;
};

/** Stub: the red test asserts every file under the directory. */
export function readRustFiles(_dir: string): RustFile[] {
  return [];
}
