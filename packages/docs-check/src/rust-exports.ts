/**
 * `pub fn` names of every closed `#[wasm_bindgen]` / `impl Engine {` block.
 * The attribute and the impl line sit at column 0, one after the other.
 * A column-0 `}` closes the block. A block with no such `}` is skipped.
 * `undefined` when no text holds a closed block.
 */
export function wasmBindgenEngineExports(texts: readonly string[]): string[] | undefined {
  const names: string[] = [];
  let closed = 0;
  for (const text of texts) {
    const found = namesIn(text);
    if (found === undefined) continue;
    closed += 1;
    for (const name of found) {
      if (!names.includes(name)) names.push(name);
    }
  }
  if (closed === 0) return undefined;
  return names;
}

/** Names of the closed blocks in one text. `undefined` when it has none. */
function namesIn(text: string): string[] | undefined {
  const lines = text.split(/\r?\n/);
  const names: string[] = [];
  let closed = 0;
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? "";
    const next = lines[index + 1];
    const opens =
      line.trimEnd() === "#[wasm_bindgen]" &&
      next !== undefined &&
      next.trimEnd() === "impl Engine {";
    if (!opens) {
      index += 1;
      continue;
    }
    let end = -1;
    for (let cursor = index + 2; cursor < lines.length; cursor += 1) {
      if ((lines[cursor] ?? "").startsWith("}")) {
        end = cursor;
        break;
      }
    }
    if (end === -1) break;
    closed += 1;
    for (const body of lines.slice(index + 2, end)) {
      const match = /\bpub fn ([A-Za-z_]\w*)/.exec(body.replace(/\/\/.*$/, ""));
      const name = match?.[1];
      if (name !== undefined && !names.includes(name)) names.push(name);
    }
    index = end + 1;
  }
  if (closed === 0) return undefined;
  return names;
}
