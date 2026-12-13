import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  addedAllowlistEntries,
  findDiffViolations,
  findLogViolations,
  isAllowlisted,
  reviewAllowlistChange,
} from './check-diff-hygiene.mjs';

const cast = ['as', 'unknown', 'as'].join(' ');
const anyAnn = [': ', 'any'].join('');
const asAny = ['as', 'any'].join(' ');
const genericAny = ['<', 'any>'].join('');
const anyList = ['any', '[]'].join('');
const tsIgnore = ['@', 'ts-ignore'].join('');
const tsExpect = ['@', 'ts-expect-error'].join('');
const lintDisable = ['lint', 'disable'].join('-');
const viMock = ['vi', 'mock('].join('.');
const viFn = ['vi', 'fn('].join('.');
const unwrap = ['.unwrap', '('].join('');
const expectCall = ['.expect', '('].join('');
const panic = ['panic!', '('].join('');
const assertBang = ['assert!', '('].join('');
const authored = ['Co', 'authored-by'].join('-');
const allowComment = ['//', ' allowlist: fixture #7'].join('');

/**
 * @param {string} file
 * @param {string[]} added
 * @returns {string}
 */
function diff(file, added) {
  return [
    `diff --git a/${file} b/${file}`,
    '--- /dev/null',
    `+++ b/${file}`,
    `@@ -0,0 +1,${added.length} @@`,
    ...added.map((line) => `+${line}`),
  ].join('\n');
}

test('rejects a double cast', () => {
  const hits = findDiffViolations(diff('src/a.ts', [`const x = value ${cast} Type;`]));
  assert.ok(hits.some((hit) => hit.rule === 'as-unknown-as'));
});

test('rejects any, directives, and mock helpers', () => {
  const lines = [
    `function f(x${anyAnn}) { return x; }`,
    `const y = value ${asAny};`,
    `type T = Promise${genericAny};`,
    `const list: ${anyList} = [];`,
    `// ${tsIgnore}`,
    `// ${tsExpect}`,
    `// eslint-${lintDisable}-next-line no-console`,
    `const mock = ${viMock} => mock);`,
    `const fn = ${viFn} => fn);`,
  ];
  const hits = findDiffViolations(diff('src/a.ts', lines));
  const expectRules = [
    'any',
    ['ts', 'ignore'].join('-'),
    ['ts', 'expect', 'error'].join('-'),
    ['lint', 'disable'].join('-'),
    ['vi', 'mock'].join('.'),
    ['vi', 'fn'].join('.'),
  ];
  for (const rule of expectRules) {
    assert.ok(hits.some((hit) => hit.rule === rule), rule);
  }
});

test('rejects unwrap, expect, panic!, and assert! on added Rust lines', () => {
  const lines = [`let a = item${unwrap});`, `let b = item${expectCall}"msg");`, `${panic}"no");`, `${assertBang}ok);`];
  const hits = findDiffViolations(diff('crates/gwen-core/src/bindings.rs', lines));
  for (const rule of ['unwrap', 'expect', 'panic!', 'assert!']) {
    assert.ok(hits.some((hit) => hit.rule === rule), rule);
  }
});

const rust = 'crates/gwen-core/src/bindings.rs';

/**
 * @param {string} file
 * @param {string[]} removed
 * @param {string[]} added
 * @returns {string}
 */
function replaced(file, removed, added) {
  return [
    `diff --git a/${file} b/${file}`,
    `--- a/${file}`,
    `+++ b/${file}`,
    `@@ -1,${removed.length} +1,${added.length} @@`,
    ...removed.map((line) => `-${line}`),
    ...added.map((line) => `+${line}`),
  ].join('\n');
}

/**
 * @param {string} file
 * @param {string[]} removed
 * @param {string} context
 * @param {string[]} added
 * @returns {string}
 */
function splitByContext(file, removed, context, added) {
  return [
    `diff --git a/${file} b/${file}`,
    `--- a/${file}`,
    `+++ b/${file}`,
    `@@ -1,${removed.length + 1} +1,${added.length + 1} @@`,
    ...removed.map((line) => `-${line}`),
    ` ${context}`,
    ...added.map((line) => `+${line}`),
  ].join('\n');
}

/** cargo fmt 1.99 split this call in crates/gwen-core/src/bindings.rs. */
function reflowDiff() {
  const before = `            engine.add_component(e.index(), e.generation(), t0, &[0u8; 4])${expectCall}"component");`;
  const after = [
    '            engine',
    '                .add_component(e.index(), e.generation(), t0, &[0u8; 4])',
    `                ${expectCall}"component");`,
  ];
  return replaced(rust, [before], after);
}

/** The base scanner still flags this reflow, so a test that calls it fails there. */
function assertReflowExempt() {
  assert.deepEqual(findDiffViolations(reflowDiff()), []);
}

test('a renamed unwrap stays flagged', () => {
  const hits = findDiffViolations(replaced(rust, [`let a = x${unwrap});`], [`let b = y${unwrap});`]));
  assert.ok(
    hits.some((hit) => hit.rule === 'unwrap'),
    'renamed unwrap',
  );
  assertReflowExempt();
});

test('a different expect stays flagged', () => {
  const hits = findDiffViolations(replaced(rust, [`x${expectCall}"ok")`], [`x.unwrap_or(0);`, `w${expectCall}"boom");`]));
  assert.ok(
    hits.some((hit) => hit.rule === 'expect' && hit.text.includes('boom')),
    'different expect',
  );
  assertReflowExempt();
});

test('a renamed typescript any stays flagged', () => {
  const hits = findDiffViolations(replaced('src/a.ts', [`let a${anyAnn} = 1;`], [`let q${anyAnn} = foo();`]));
  assert.ok(
    hits.some((hit) => hit.rule === 'any'),
    'typescript any',
  );
  assertReflowExempt();
});

test('a rustfmt reflow of the same expect is exempt', () => {
  assert.deepEqual(findDiffViolations(reflowDiff()), []);
});

test('a line comment unwrapped into code stays flagged', () => {
  const hits = findDiffViolations(replaced(rust, [`// let v = x${unwrap});`], ['//', `let v = x${unwrap});`]));
  assert.ok(
    hits.some((hit) => hit.rule === 'unwrap' && hit.text.startsWith('let v')),
    'line comment',
  );
  assertReflowExempt();
});

test('a doc comment unwrapped into code stays flagged', () => {
  const hits = findDiffViolations(
    replaced(rust, [`/// let v = parse(s)${unwrap});`], ['///', `let v = parse(s)${unwrap});`]),
  );
  assert.ok(
    hits.some((hit) => hit.rule === 'unwrap' && hit.text.startsWith('let v')),
    'doc comment',
  );
  assertReflowExempt();
});

test('a block comment star line moved into code stays flagged', () => {
  const hits = findDiffViolations(replaced(rust, [` * let v = x${unwrap});`], [' *', `let v = x${unwrap});`]));
  assert.ok(
    hits.some((hit) => hit.rule === 'unwrap' && hit.text.startsWith('let v')),
    'block comment',
  );
  assertReflowExempt();
});

test('a commented panic moved into code stays flagged', () => {
  const hits = findDiffViolations(replaced(rust, [`// ${panic}"x");`], ['//', `${panic}"x");`]));
  assert.ok(
    hits.some((hit) => hit.rule === 'panic!' && !hit.text.startsWith('//')),
    'panic comment',
  );
  assertReflowExempt();
});

test('a trailing comment moved into a statement stays flagged', () => {
  const hits = findDiffViolations(
    replaced(rust, [`foo(); // return x${unwrap});`], ['foo(); //', `return x${unwrap});`]),
  );
  assert.ok(
    hits.some((hit) => hit.rule === 'unwrap' && hit.text.startsWith('return')),
    'trailing comment',
  );
  assertReflowExempt();
});

test('a todo comment moved into unwrap stays flagged', () => {
  const hits = findDiffViolations(replaced(rust, ['// TODO', `// v${unwrap});`], ['// TODO //', `v${unwrap});`]));
  assert.ok(
    hits.some((hit) => hit.rule === 'unwrap' && hit.text.startsWith('v')),
    'todo comment',
  );
  assertReflowExempt();
});

test('typescript whitespace around any stays flagged', () => {
  const hits = findDiffViolations(replaced('src/a.ts', [`  const label${anyAnn} = 1;`], [`const label${anyAnn} = 1;`]));
  assert.ok(
    hits.some((hit) => hit.rule === 'any'),
    'typescript whitespace',
  );
  assertReflowExempt();
});

test('one removed line exempts only one identical added line', () => {
  const line = `item${unwrap});`;
  const hits = findDiffViolations(replaced(rust, [line], [line, line])).filter((hit) => hit.rule === 'unwrap');
  assert.equal(hits.length, 1);
});

test('a reflow split across tokens is exempt', () => {
  const hits = findDiffViolations(
    replaced(rust, ['let value = item.un', 'wrap();'], ['let value = item', `${unwrap});`]),
  );
  assert.deepEqual(hits, []);
});

test('two removed lines joined into one added line are exempt', () => {
  const hits = findDiffViolations(
    replaced(rust, ['let value = item', `${unwrap});`], [`let value = item${unwrap});`]),
  );
  assert.deepEqual(hits, []);
});

test('a split call beside a new unwrap keeps the unwrap flagged', () => {
  const before = `engine.add_component(e.index(), e.generation(), t0, &[0u8; 4])${expectCall}"component");`;
  const hits = findDiffViolations(
    replaced(
      rust,
      [before],
      ['engine', '.add_component(e.index(), e.generation(), t0, &[0u8; 4])', `${expectCall}"component");`, `extra${unwrap});`],
    ),
  );
  assert.deepEqual(
    hits.map((hit) => hit.rule),
    ['unwrap'],
  );
  assert.ok(hits.every((hit) => hit.text.startsWith('extra')));
});

test('joined lines beside a new unwrap keep the unwrap flagged', () => {
  const joined = `engine.add_component(e.index(), e.generation(), t0, &[0u8; 4])${expectCall}"component");`;
  const hits = findDiffViolations(
    replaced(
      rust,
      ['engine', '.add_component(e.index(), e.generation(), t0, &[0u8; 4])', `${expectCall}"component");`],
      [joined, `extra${unwrap});`],
    ),
  );
  assert.deepEqual(
    hits.map((hit) => hit.rule),
    ['unwrap'],
  );
  assert.ok(hits.every((hit) => hit.text.startsWith('extra')));
});

test('a vertical expect with a trailing comma is exempt', () => {
  const hits = findDiffViolations(
    replaced(rust, [`value${expectCall}"msg");`], ['value', `${expectCall}`, '"msg",', ');']),
  );
  assert.deepEqual(hits, []);
});

test('expect with two arguments stays flagged', () => {
  const hits = findDiffViolations(replaced(rust, [`x${expectCall}"a")`], [`x${expectCall}"a","b")`]));
  assert.ok(
    hits.some((hit) => hit.rule === 'expect'),
    'two arguments',
  );
  assertReflowExempt();
});

test('a space inside an expect string stays flagged', () => {
  const hits = findDiffViolations(replaced(rust, [`x${expectCall}"ab")`], [`x${expectCall}"a b")`]));
  assert.ok(
    hits.some((hit) => hit.rule === 'expect'),
    'space inside string',
  );
  assertReflowExempt();
});

test('a context line between identical unwraps stays flagged', () => {
  const line = `item${unwrap});`;
  const hits = findDiffViolations(splitByContext(rust, [line], 'let kept = 1;', [line]));
  assert.ok(
    hits.some((hit) => hit.rule === 'unwrap'),
    'context line',
  );
  assertReflowExempt();
});

test('does not flag vitest expect or the word any in TypeScript', () => {
  const hits = findDiffViolations(
    diff('src/a.test.ts', ['expect(1).toBe(1);', 'const many = 1;', '// read any file the user passed']),
  );
  assert.deepEqual(hits, []);
});

test('does not flag Rust panic tokens in a TypeScript file', () => {
  const hits = findDiffViolations(diff('src/a.ts', [`const label = "${panic}docs)";`]));
  assert.deepEqual(hits, []);
});

test('a same-line allowlist comment grants nothing', () => {
  const line = `const x = value ${cast} Type; ${allowComment}`;
  const hits = findDiffViolations(diff('src/a.ts', [line]));
  assert.ok(hits.some((hit) => hit.rule === 'as-unknown-as'));
  assert.ok(hits.some((hit) => hit.text === 'invalid: use allowlist.json'));
});

test('a missing allowlist entry does not skip a flagged line', () => {
  const line = `const x = value ${cast} Type; ${allowComment}`;
  const entries = [{ file: 'src/other.ts', rule: 'as-unknown-as', reason: 'other file', ticket: '#7' }];
  const hits = findDiffViolations(diff('src/a.ts', [line]), entries);
  assert.ok(hits.some((hit) => hit.rule === 'as-unknown-as'));
  assert.equal(isAllowlisted(entries, 'src/a.ts', 'as-unknown-as'), false);
});

test('an allowlist entry skips that file and rule', () => {
  const line = `const x = value ${cast} Type;`;
  const entries = [{ file: 'src/a.ts', rule: 'as-unknown-as', reason: 'fixture', ticket: '#7' }];
  assert.equal(isAllowlisted(entries, 'src/a.ts', 'as-unknown-as'), true);
  assert.deepEqual(findDiffViolations(diff('src/a.ts', [line]), entries), []);
});

test('an allowlist.json change without the label fails', () => {
  const text = [diff('scripts/agent-hygiene/allowlist.json', ['[]']), diff('src/a.ts', [`const x = value ${cast} Type; ${allowComment}`])].join(
    '\n',
  );
  assert.deepEqual(reviewAllowlistChange(text, false), [
    'allowlist changed: needs a maintainer-applied allowlist-approved label',
  ]);
  const hits = findDiffViolations(text, []);
  assert.ok(hits.some((hit) => hit.rule === 'as-unknown-as'));
});

test('an allowlist.json change with the label passes', () => {
  const text = diff('scripts/agent-hygiene/allowlist.json', ['[]']);
  assert.deepEqual(reviewAllowlistChange(text, true), []);
});

test('does not flag a removed line', () => {
  const text = [
    'diff --git a/src/a.ts b/src/a.ts',
    '--- a/src/a.ts',
    '+++ b/src/a.ts',
    '@@ -1 +1 @@',
    `-const x = value ${cast} Type;`,
    '+const x = 1;',
  ].join('\n');
  assert.deepEqual(findDiffViolations(text), []);
});

test('rejects spyOn and mock helpers under integration-wasm', () => {
  const file = 'packages/core/tests/integration-wasm/engine.test.ts';
  const hits = findDiffViolations(diff(file, [`vi.spyOn(api, "step");`, `const f = ${viFn} => f);`]));
  assert.ok(hits.some((hit) => hit.rule === 'spyOn'));
  assert.ok(hits.some((hit) => hit.rule === ['vi', 'fn'].join('.')));
});

test('allows spyOn outside integration-wasm', () => {
  const hits = findDiffViolations(diff('packages/core/tests/engine.test.ts', ['vi.spyOn(api, "step");']));
  assert.deepEqual(hits, []);
});

test('rejects an attribution trailer', () => {
  const hits = findLogViolations(`ci: probe\n\n${authored}: A <a@example.com>\n\x1e`);
  assert.equal(hits.length, 1);
  assert.equal(hits[0]?.rule, 'attribution');
});

test('accepts a clean log', () => {
  assert.deepEqual(findLogViolations('ci: add checks\n\nNo trailer.\n\x1e'), []);
});

test('creating allowlist.json empty needs no label', () => {
  const text = diff('scripts/agent-hygiene/allowlist.json', ['[]']);
  assert.deepEqual(reviewAllowlistChange(text, false, [], []), []);
});

test('an unchanged allowlist needs no label', () => {
  const entry = { file: 'src/a.ts', rule: 'as-unknown-as', reason: 'fixture', ticket: '#7' };
  const text = diff('scripts/agent-hygiene/allowlist.json', ['[]']);
  assert.deepEqual(reviewAllowlistChange(text, false, [entry], [entry]), []);
});

test('removing an allowlist entry needs no label', () => {
  const entry = { file: 'src/a.ts', rule: 'as-unknown-as', reason: 'fixture', ticket: '#7' };
  const text = diff('scripts/agent-hygiene/allowlist.json', ['[]']);
  assert.deepEqual(reviewAllowlistChange(text, false, [entry], []), []);
});

test('adding an allowlist entry without the label fails', () => {
  const entry = { file: 'src/a.ts', rule: 'as-unknown-as', reason: 'fixture', ticket: '#7' };
  const text = diff('scripts/agent-hygiene/allowlist.json', ['[{}]']);
  assert.deepEqual(reviewAllowlistChange(text, false, [], [entry]), [
    'allowlist changed: needs a maintainer-applied allowlist-approved label',
  ]);
  assert.deepEqual(addedAllowlistEntries([], [entry]), [entry]);
});

test('changing the reason of an existing entry counts as a new entry', () => {
  const before = { file: 'src/a.ts', rule: 'as-unknown-as', reason: 'fixture', ticket: '#7' };
  const after = { file: 'src/a.ts', rule: 'as-unknown-as', reason: 'because', ticket: '#7' };
  const text = diff('scripts/agent-hygiene/allowlist.json', ['[{}]']);
  assert.equal(reviewAllowlistChange(text, false, [before], [after]).length, 1);
});

test('without the entry lists the label stays required', () => {
  const text = diff('scripts/agent-hygiene/allowlist.json', ['[]']);
  assert.equal(reviewAllowlistChange(text, false, null, []).length, 1);
  assert.equal(reviewAllowlistChange(text, false, [], null).length, 1);
});

test('a diff that does not touch allowlist.json never needs the label', () => {
  const text = diff('src/a.ts', ['const x = 1;']);
  assert.deepEqual(reviewAllowlistChange(text, false, [], []), []);
});

const wasmFile = 'packages/core/tests/integration-wasm/engine.test.ts';

test('rejects createRealEngine without dispose in finally or afterEach', () => {
  const hits = findDiffViolations(
    diff(wasmFile, ['const handle = await createRealEngine();', 'handle.step();']),
  );
  assert.ok(hits.some((hit) => hit.rule === 'wasm-dispose'));
});

test('rejects dispose that sits outside finally and afterEach', () => {
  const hits = findDiffViolations(
    diff(wasmFile, ['function cleanup() { handle.dispose(); }', 'const handle = await createRealEngine();']),
  );
  assert.ok(hits.some((hit) => hit.rule === 'wasm-dispose'));
});

test('accepts dispose inside finally', () => {
  const bare = findDiffViolations(diff(wasmFile, ['const handle = await createRealEngine();']));
  const hits = findDiffViolations(
    diff(wasmFile, [
      'const handle = await createRealEngine();',
      'try {',
      '  handle.step();',
      '} finally {',
      '  await handle.dispose();',
      '}',
    ]),
  );
  assert.ok(bare.some((hit) => hit.rule === 'wasm-dispose'));
  assert.deepEqual(
    hits.filter((hit) => hit.rule === 'wasm-dispose' || hit.rule === 'expect-in-finally'),
    [],
  );
});

test('accepts dispose inside afterEach', () => {
  const bare = findDiffViolations(diff(wasmFile, ['const handle = await createRealEngine();']));
  const hits = findDiffViolations(
    diff(wasmFile, [
      'afterEach(() => {',
      '  handle.dispose();',
      '});',
      'const handle = await createRealEngine();',
    ]),
  );
  assert.ok(bare.some((hit) => hit.rule === 'wasm-dispose'));
  assert.deepEqual(
    hits.filter((hit) => hit.rule === 'wasm-dispose'),
    [],
  );
});

test('rejects an added expect inside finally', () => {
  const hits = findDiffViolations(
    diff(wasmFile, [
      'const handle = await createRealEngine();',
      'try {',
      '  handle.step();',
      '} finally {',
      '  expect(1).toBe(1);',
      '  await handle.dispose();',
      '}',
    ]),
  );
  assert.ok(hits.some((hit) => hit.rule === 'expect-in-finally'));
});

test('allows expect outside finally', () => {
  const inside = findDiffViolations(
    diff(wasmFile, [
      'const handle = await createRealEngine();',
      'try {',
      '  handle.step();',
      '} finally {',
      '  expect(1).toBe(1);',
      '  await handle.dispose();',
      '}',
    ]),
  );
  const hits = findDiffViolations(
    diff(wasmFile, [
      'const handle = await createRealEngine();',
      'try {',
      '  handle.step();',
      '  expect(1).toBe(1);',
      '} finally {',
      '  await handle.dispose();',
      '}',
    ]),
  );
  assert.ok(inside.some((hit) => hit.rule === 'expect-in-finally'));
  assert.deepEqual(
    hits.filter((hit) => hit.rule === 'expect-in-finally'),
    [],
  );
});

test('does not flag a pre-existing expect inside finally', () => {
  const content = [
    'const handle = await createRealEngine();',
    'try {',
    '  handle.step();',
    '} finally {',
    '  expect(1).toBe(1);',
    '  const note = 1;',
    '  await handle.dispose();',
    '}',
  ].join('\n');
  const text = [
    `diff --git a/${wasmFile} b/${wasmFile}`,
    `--- a/${wasmFile}`,
    `+++ b/${wasmFile}`,
    '@@ -1,7 +1,8 @@',
    ' const handle = await createRealEngine();',
    ' try {',
    '   handle.step();',
    ' } finally {',
    '   expect(1).toBe(1);',
    '+  const note = 1;',
    '   await handle.dispose();',
    ' }',
  ].join('\n');
  const added = findDiffViolations(
    diff(wasmFile, [
      'const handle = await createRealEngine();',
      'try {',
      '  handle.step();',
      '} finally {',
      '  expect(1).toBe(1);',
      '  await handle.dispose();',
      '}',
    ]),
  );
  const hits = findDiffViolations(text, [], { [wasmFile]: content });
  assert.ok(added.some((hit) => hit.rule === 'expect-in-finally'));
  assert.deepEqual(
    hits.filter((hit) => hit.rule === 'expect-in-finally' || hit.rule === 'wasm-dispose'),
    [],
  );
});

test('rejects a changed file that calls createRealEngine and never disposes', () => {
  const content = 'const handle = await createRealEngine();\nhandle.step();\n';
  const text = [
    `diff --git a/${wasmFile} b/${wasmFile}`,
    `--- a/${wasmFile}`,
    `+++ b/${wasmFile}`,
    '@@ -1 +1,2 @@',
    ' const handle = await createRealEngine();',
    '+handle.step();',
  ].join('\n');
  const hits = findDiffViolations(text, [], { [wasmFile]: content });
  assert.ok(hits.some((hit) => hit.rule === 'wasm-dispose'));
});

test('does not require dispose outside integration-wasm', () => {
  const inside = findDiffViolations(diff(wasmFile, ['await createRealEngine();']));
  const hits = findDiffViolations(diff('packages/core/src/testing.ts', ['await createRealEngine();']));
  assert.ok(inside.some((hit) => hit.rule === 'wasm-dispose'));
  assert.deepEqual(hits, []);
});

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

/**
 * @param {string} file
 * @returns {{ file: string, rule: string, text: string }[]}
 */
function scanWasmFile(file) {
  const content = readFileSync(`${repoRoot}/${file}`, 'utf8');
  return findDiffViolations(diff(file, content.split('\n'))).filter((hit) => hit.rule === 'wasm-dispose');
}

test('accepts engine.stop in finally for a destructured engine', () => {
  const bare = findDiffViolations(diff(wasmFile, ['const { engine } = await createRealEngine();']));
  const hits = findDiffViolations(
    diff(wasmFile, [
      'const { engine } = await createRealEngine();',
      'try {',
      '  engine.step();',
      '} finally {',
      '  await engine.stop();',
      '}',
    ]),
  );
  const renamed = findDiffViolations(
    diff(wasmFile, [
      'const { engine: eng } = await createRealEngine();',
      'try {',
      '  eng.step();',
      '} finally {',
      '  await eng.stop();',
      '}',
    ]),
  );
  assert.ok(bare.some((hit) => hit.rule === 'wasm-dispose'));
  assert.deepEqual(
    hits.filter((hit) => hit.rule === 'wasm-dispose'),
    [],
  );
  assert.deepEqual(
    renamed.filter((hit) => hit.rule === 'wasm-dispose'),
    [],
  );
});

test('accepts handle.engine.stop in finally', () => {
  const bare = findDiffViolations(diff(wasmFile, ['const handle = await createRealEngine();']));
  const hits = findDiffViolations(
    diff(wasmFile, [
      'const handle = await createRealEngine();',
      'try {',
      '  handle.step();',
      '} finally {',
      '  await handle.engine.stop();',
      '}',
    ]),
  );
  assert.ok(bare.some((hit) => hit.rule === 'wasm-dispose'));
  assert.deepEqual(
    hits.filter((hit) => hit.rule === 'wasm-dispose'),
    [],
  );
});

test('rejects two engines when only one is disposed', () => {
  const hits = findDiffViolations(
    diff(wasmFile, [
      'const first = await createRealEngine();',
      'const second = await createRealEngine();',
      'try {',
      '  first.step();',
      '} finally {',
      '  await first.dispose();',
      '}',
    ]),
  );
  assert.ok(hits.some((hit) => hit.rule === 'wasm-dispose'));
});

test('rejects an unrelated dispose call', () => {
  const hits = findDiffViolations(
    diff(wasmFile, [
      'function dispose() { return 1; }',
      'const handle = await createRealEngine();',
      'try {',
      '  handle.step();',
      '} finally {',
      '  dispose();',
      '}',
    ]),
  );
  assert.ok(hits.some((hit) => hit.rule === 'wasm-dispose'));
});

test('rejects createRealEngine imported under another name', () => {
  const bare = findDiffViolations(
    diff(wasmFile, [
      'import { createRealEngine as make } from "./harness.js";',
      'const handle = await make();',
    ]),
  );
  const hits = findDiffViolations(
    diff(wasmFile, [
      'import { createRealEngine as make } from "./harness.js";',
      'const handle = await make();',
      'try {',
      '  handle.step();',
      '} finally {',
      '  await handle.dispose();',
      '}',
    ]),
  );
  assert.ok(bare.some((hit) => hit.rule === 'wasm-dispose'));
  assert.deepEqual(
    hits.filter((hit) => hit.rule === 'wasm-dispose'),
    [],
  );
});

test('rejects a local function named dispose', () => {
  const hits = findDiffViolations(
    diff(wasmFile, [
      'const { engine } = await createRealEngine();',
      'const dispose = async () => { await engine.stop(); };',
      'try {',
      '  engine.step();',
      '} finally {',
      '  await dispose();',
      '}',
    ]),
  );
  assert.ok(hits.some((hit) => hit.rule === 'wasm-dispose'));
});

test('rejects dispose inside promise.finally', () => {
  const hits = findDiffViolations(
    diff(wasmFile, [
      'const handle = await createRealEngine();',
      'promise.finally(() => {',
      '  handle.dispose();',
      '});',
    ]),
  );
  assert.ok(hits.some((hit) => hit.rule === 'wasm-dispose'));
});

test('initial-scene-activation is not a wasm-dispose hit', () => {
  const bare = findDiffViolations(diff(wasmFile, ['const { engine } = await createRealEngine();']));
  assert.ok(bare.some((hit) => hit.rule === 'wasm-dispose'));
  assert.deepEqual(scanWasmFile('packages/core/tests/integration-wasm/initial-scene-activation.test.ts'), []);
});

test('p1-memory-growth is not a wasm-dispose hit', () => {
  const bare = findDiffViolations(diff(wasmFile, ['const { engine } = await createRealEngine();']));
  assert.ok(bare.some((hit) => hit.rule === 'wasm-dispose'));
  assert.deepEqual(scanWasmFile('packages/core/tests/integration-wasm/p1-memory-growth.test.ts'), []);
});

test('query-accessor is not a wasm-dispose hit', () => {
  const bare = findDiffViolations(diff(wasmFile, ['const handle = await createRealEngine();']));
  assert.ok(bare.some((hit) => hit.rule === 'wasm-dispose'));
  assert.deepEqual(scanWasmFile('packages/core/tests/integration-wasm/query-accessor.test.ts'), []);
});

test('p1-error-policy disposes every real engine', () => {
  const bare = findDiffViolations(diff(wasmFile, ['const { engine } = await createRealEngine();']));
  assert.ok(bare.some((hit) => hit.rule === 'wasm-dispose'));
  assert.deepEqual(scanWasmFile('packages/physics2d/tests/integration-wasm/p1-error-policy.test.ts'), []);
});

test('p54-stale-physics-handles disposes every real engine', () => {
  const bare = findDiffViolations(diff(wasmFile, ['const handle = await createRealEngine();']));
  assert.ok(bare.some((hit) => hit.rule === 'wasm-dispose'));
  assert.deepEqual(scanWasmFile('packages/integration/tests/integration-wasm/p54-stale-physics-handles.test.ts'), []);
});

test('wasm-errors disposes every real engine', () => {
  const bare = findDiffViolations(diff(wasmFile, ['const { engine } = await createRealEngine();']));
  assert.ok(bare.some((hit) => hit.rule === 'wasm-dispose'));
  assert.deepEqual(scanWasmFile('packages/core/tests/integration-wasm/wasm-errors.test.ts'), []);
});

test('wasm-trap disposes every real engine', () => {
  const bare = findDiffViolations(diff(wasmFile, ['const { engine } = await createRealEngine();']));
  assert.ok(bare.some((hit) => hit.rule === 'wasm-dispose'));
  assert.deepEqual(scanWasmFile('packages/core/tests/integration-wasm/wasm-trap.test.ts'), []);
});

test('netcode-ready local dispose is still a wasm-dispose hit', () => {
  const bare = findDiffViolations(diff(wasmFile, ['const handle = await createRealEngine();']));
  assert.ok(bare.some((hit) => hit.rule === 'wasm-dispose'));
  // The pre-#70 netcode-ready shape: a local dispose that stops engines through
  // handle.engine.stop() instead of the harness dispose().
  const local = findDiffViolations(
    diff('packages/core/tests/integration-wasm/netcode-ready.test.ts', [
      'const first = await createRealEngine({ variant: "physics2d" });',
      'const second = await createRealEngine({ variant: "physics2d" });',
      'const stopped = new Set<Handle>();',
      'const stopOnce = async (handle: Handle): Promise<void> => {',
      '  if (stopped.has(handle)) return;',
      '  await handle.engine.stop();',
      '  stopped.add(handle);',
      '};',
      'const dispose = async (): Promise<void> => {',
      '  await stopOnce(first);',
      '  await stopOnce(second);',
      '};',
      'try {',
      '  await first.advance(STEPS, DT);',
      '  await stopOnce(first);',
      '} finally {',
      '  await dispose();',
      '}',
    ]),
  );
  assert.ok(local.some((hit) => hit.rule === 'wasm-dispose'));
});

test('determinism local dispose is still a wasm-dispose hit', () => {
  const bare = findDiffViolations(diff(wasmFile, ['const { engine } = await createRealEngine();']));
  assert.ok(bare.some((hit) => hit.rule === 'wasm-dispose'));
  // The pre-#70 determinism shape: a local dispose that calls engine.stop()
  // on a destructured engine instead of the harness dispose().
  const local = findDiffViolations(
    diff('packages/core/tests/integration-wasm/determinism.test.ts', [
      'const { engine, bridge, advance } = await createRealEngine({',
      '  variant,',
      '  maxEntities: MAX_ENTITIES,',
      '  physicsHz: 60,',
      '});',
      'let unsubscribe = (): void => {};',
      'const dispose = async (): Promise<void> => {',
      '  unsubscribe();',
      '  await engine.stop();',
      '};',
      'try {',
      '  await advance(1, DT);',
      '  return captureWorldBytes(engine, bridge, ids, physics);',
      '} finally {',
      '  await dispose();',
      '}',
    ]),
  );
  assert.ok(local.some((hit) => hit.rule === 'wasm-dispose'));
});

test('rejects createRealEngine called through a namespace import', () => {
  const bare = findDiffViolations(
    diff(wasmFile, [
      "import * as H from './harness.js';",
      'const handle = await H.createRealEngine();',
      'handle.step();',
    ]),
  );
  assert.ok(bare.some((hit) => hit.rule === 'wasm-dispose'));
  const guarded = findDiffViolations(
    diff(wasmFile, [
      "import * as H from './harness.js';",
      'const handle = await H.createRealEngine();',
      'try {',
      '  handle.step();',
      '} finally {',
      '  await handle.dispose();',
      '}',
    ]),
  );
  assert.ok(!guarded.some((hit) => hit.rule === 'wasm-dispose'));
});

test('rejects a binding assigned two engines with one dispose', () => {
  const hits = findDiffViolations(
    diff(wasmFile, [
      'let handle = await createRealEngine();',
      'handle = await createRealEngine();',
      'try {',
      '  handle.step();',
      '} finally {',
      '  await handle.dispose();',
      '}',
    ]),
  );
  assert.ok(hits.some((hit) => hit.rule === 'wasm-dispose'));
  const late = findDiffViolations(
    diff(wasmFile, [
      'let handle;',
      'try {',
      '  handle = await createRealEngine();',
      '  handle.step();',
      '} finally {',
      '  await handle?.dispose();',
      '}',
    ]),
  );
  assert.ok(!late.some((hit) => hit.rule === 'wasm-dispose'));
});

/**
 * @param {string[]} lines
 * @returns {boolean}
 */
function disposeHit(lines) {
  return findDiffViolations(diff(wasmFile, lines)).some((hit) => hit.rule === 'wasm-dispose');
}

test('rejects createRealEngine reached through a renamed or computed reference', () => {
  const shapes = [
    ["import * as H from './harness.js';", 'const { createRealEngine: mk } = H;', 'const handle = await mk();'],
    ["import * as H from './harness.js';", 'const mk = H.createRealEngine;', 'const handle = await mk();'],
    ["import * as H from './harness.js';", "const handle = await H['createRealEngine']();"],
    ["const { createRealEngine: mk } = await import('./harness.js');", 'const handle = await mk();'],
    ["const { engine } = await (await import('./harness.js')).createRealEngine();"],
  ];
  for (const shape of shapes) {
    assert.ok(disposeHit([...shape, 'handle.step();']), shape.join('\n'));
  }
  const guarded = [
    ["import * as H from './harness.js';", 'const mk = H.createRealEngine;', 'const handle = await mk();'],
    ['try {', '  handle.step();', '} finally {', '  await handle.dispose();', '}'],
  ].flat();
  assert.ok(!disposeHit(guarded), guarded.join('\n'));
});

test('rejects a dispose behind a condition that never holds', () => {
  const dead = [
    'const handle = await createRealEngine();',
    'try {',
    '  handle.step();',
    '} finally {',
    '  if (false) handle.dispose();',
    '}',
  ];
  assert.ok(disposeHit(dead));
  const live = dead.map((line) => line.replace('if (false)', 'if (handle)'));
  assert.ok(!disposeHit(live), live.join('\n'));
});

test('accepts engines pushed into an array and released by a loop in finally', () => {
  const loop = [
    'const engines = [];',
    'try {',
    '  engines.push(await createRealEngine());',
    '  engines.push(await createRealEngine());',
    '} finally {',
    '  for (const h of engines) await h.dispose();',
    '}',
  ];
  assert.ok(!disposeHit(loop), loop.join('\n'));
  const leaked = loop.filter((line) => !line.includes('dispose'));
  assert.ok(disposeHit(leaked), leaked.join('\n'));
});

/**
 * @param {string[]} setup
 * @param {string[]} cleanup
 * @returns {string[]}
 */
function withFinally(setup, cleanup) {
  return [...setup, 'try {', '  handle.step();', '} finally {', ...cleanup.map((line) => `  ${line}`), '}'];
}

test('rejects a dispose behind a falsy literal or a bare return, accepts one behind a local flag', () => {
  const setup = ['const handle = await createRealEngine();'];
  const shapes = [
    ['false && handle.dispose();'],
    ['if (handle && false) handle.dispose();'],
    ['if (false) {', '  log();', '  handle.dispose();', '}'],
    ['return;', 'handle.dispose();'],
  ];
  for (const cleanup of shapes) {
    const lines = withFinally(setup, cleanup);
    assert.ok(disposeHit(lines), lines.join('\n'));
  }
  const flagged = withFinally(
    ['const handle = await createRealEngine();', 'let disposed = false;'],
    ['if (!disposed) await handle.dispose();'],
  );
  assert.ok(!disposeHit(flagged), flagged.join('\n'));
  const block = withFinally(
    ['const handle = await createRealEngine();', 'let disposed = false;'],
    ['if (!disposed) {', '  await handle.dispose();', '}'],
  );
  assert.ok(!disposeHit(block), block.join('\n'));
});

test('rejects a dispose behind an always-false or, comparison, loop, ternary, return value or throw', () => {
  const setup = ['const handle = await createRealEngine();'];
  const shapes = [
    ['if (false || false) handle.dispose();'],
    ['if (0 === 1) handle.dispose();'],
    ['while (false) {', '  handle.dispose();', '}'],
    ['false ? handle.dispose() : 0;'],
    ['return undefined;', 'handle.dispose();'],
    ["throw new Error('stop');", 'handle.dispose();'],
  ];
  for (const cleanup of shapes) {
    const lines = withFinally(setup, cleanup);
    assert.ok(disposeHit(lines), lines.join('\n'));
  }
  const live = withFinally(setup, ['if (handle || false) await handle.dispose();']);
  assert.ok(!disposeHit(live), live.join('\n'));
});

test('accepts an engine created in beforeEach and released in afterEach of the same scope', () => {
  const lines = [
    'let handle;',
    'beforeEach(async () => {',
    '  handle = await createRealEngine();',
    '});',
    'afterEach(() => handle.dispose());',
  ];
  assert.ok(!disposeHit(lines), lines.join('\n'));
  const nested = [
    "describe('x', () => {",
    '  let handle;',
    '  beforeEach(async () => {',
    '    handle = await createRealEngine();',
    '  });',
    '  afterEach(async () => {',
    '    await handle.dispose();',
    '  });',
    '});',
  ];
  assert.ok(!disposeHit(nested), nested.join('\n'));
  const leaked = lines.slice(0, 4);
  assert.ok(disposeHit(leaked), leaked.join('\n'));
});

const hygieneScript = fileURLToPath(new URL('./check-diff-hygiene.mjs', import.meta.url));

/**
 * @param {Record<string, string>} [extra]
 */
function childEnv(extra = {}) {
  /** @type {Record<string, string | undefined>} */
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith('GIT_')) continue;
    if (key === 'GITHUB_STEP_SUMMARY') continue;
    env[key] = value;
  }
  return { ...env, ...extra };
}

/**
 * @param {string} dir
 * @param {string[]} args
 * @param {Record<string, string | undefined>} env
 */
function gitFixture(dir, args, env) {
  const result = spawnSync('git', args, { cwd: dir, env, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`${args.join(' ')}\n${result.stderr}`);
  return (result.stdout ?? '').trim();
}

function initFixture() {
  const dir = mkdtempSync(path.join(tmpdir(), 'hygiene-'));
  const env = childEnv();
  gitFixture(dir, ['init', '-b', 'main'], env);
  gitFixture(dir, ['config', 'user.email', 'move-proof@example.com'], env);
  gitFixture(dir, ['config', 'user.name', 'move-proof'], env);
  gitFixture(dir, ['config', 'commit.gpgsign', 'false'], env);
  gitFixture(dir, ['config', 'core.hooksPath', '/dev/null'], env);
  gitFixture(dir, ['config', 'diff.renames', 'false'], env);
  return { dir, env };
}

/**
 * @param {string} dir
 * @param {Record<string, string | undefined>} env
 */
function runHygiene(dir, env) {
  return spawnSync(process.execPath, [hygieneScript], { cwd: dir, env, encoding: 'utf8' });
}

test('a renamed file is scanned as a rename and proven as a move', () => {
  const { dir, env } = initFixture();
  try {
    const lines = [
      'fn f() {',
      '    let a = 1;',
      '    let b = 1;',
      '    let c = 1;',
      '    let d = 1;',
      '    let e = 1;',
      '}',
    ];
    mkdirSync(path.join(dir, 'src'));
    writeFileSync(path.join(dir, 'src/a.rs'), `${lines.join('\n')}\n`);
    gitFixture(dir, ['add', '.'], env);
    gitFixture(dir, ['commit', '-m', 'add a'], env);
    const base = gitFixture(dir, ['rev-parse', 'HEAD'], env);
    const changed = lines.map((line) => (line === '    let c = 1;' ? '    let c = 2;' : line));
    writeFileSync(path.join(dir, 'src/b.rs'), `${changed.join('\n')}\n`);
    rmSync(path.join(dir, 'src/a.rs'));
    gitFixture(dir, ['add', '-A'], env);
    gitFixture(dir, ['commit', '-m', 'rename a'], env);
    const result = runHygiene(dir, childEnv({ HYGIENE_BASE: base }));
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout ?? '', /moved 6 glue 0 edited 1/, result.stdout ?? '');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const disable = `  // ${['eslint', 'disable'].join('-')}-next-line no-console`;
const tLines = (importPath) => [
  `import { a } from '${importPath}';`,
  'export const t1 = 1;',
  'export const t2 = 2;',
  'export const t3 = 3;',
  'export const t4 = 4;',
  'export const t5 = 5;',
  'export const t6 = 6;',
  'export const t7 = 7;',
  'export const t8 = a;',
];
const consts = ['export const s1 = 1;', 'export const s2 = 2;', 'export const s3 = 3;', 'export const s4 = 4;'];
const fLines = (log) => ['export function f() {', disable, `  console.log('${log}');`, '}'];

/**
 * Commits `files` (a null content deletes the file) and returns the new HEAD.
 * @param {string} dir
 * @param {Record<string, string | undefined>} env
 * @param {Record<string, string[] | null>} files
 */
function commitFiles(dir, env, files) {
  for (const [name, lines] of Object.entries(files)) {
    if (lines === null) {
      rmSync(path.join(dir, name));
      continue;
    }
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), `${lines.join('\n')}\n`);
  }
  gitFixture(dir, ['add', '-A'], env);
  gitFixture(dir, ['commit', '-m', 'step'], env);
  return gitFixture(dir, ['rev-parse', 'HEAD'], env);
}

/**
 * Base: a near-total rename source and a file holding `f`. Head: the rename
 * (one import rewritten) and `extra` files.
 * @param {Record<string, string[] | null>} extra
 * @param {string[]} [tail] lines kept unchanged at the end of the renamed file
 * @param {boolean} [edit] also edit one const line of the renamed file, so the proof fails
 */
function renameFixture(extra, tail = [], edit = false) {
  const { dir, env } = initFixture();
  const base = commitFiles(dir, env, {
    'src/hooks/t.ts': [...tLines('./a'), ...tail],
    'src/hooks/s.ts': [...consts, ...fLines('x')],
  });
  commitFiles(dir, env, { 'src/hooks/t.ts': null, 'src/bridge/t.ts': [...tLines('../hooks/a').map((line) => (edit ? line.replace('t5 = 5', 't5 = 50') : line)), ...tail], ...extra });
  return { dir, run: () => runHygiene(dir, childEnv({ HYGIENE_BASE: base })) };
}

test('a move read as a rename is proven on the no-renames diff', () => {
  const cases = [
    {
      name: 'moved function',
      extra: { 'src/hooks/s.ts': consts, 'src/bridge/f.ts': fLines('x') },
      status: 0,
      summary: /edited 0/,
    },
    {
      name: 'edited line next to the lint directive',
      extra: { 'src/hooks/s.ts': consts, 'src/bridge/f.ts': fLines('y') },
      status: 1,
      summary: /edited 1/,
      stderr: new RegExp(lintDisable),
    },
    {
      name: 'added lint directive',
      extra: { 'src/bridge/g.ts': fLines('z') },
      status: 1,
      stderr: new RegExp(`src/bridge/g\\.ts: ${lintDisable}`),
    },
  ];
  for (const item of cases) {
    const { dir, run } = renameFixture(item.extra);
    try {
      const result = run();
      assert.equal(result.status, item.status, `${item.name}: ${result.stderr}${result.stdout}`);
      if (item.summary) assert.match(`${result.stdout}${result.stderr}`, item.summary, item.name);
      if (item.stderr) assert.match(result.stderr ?? '', item.stderr, item.name);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('the scans read a rename as a rename, so an unchanged line of a renamed file is not flagged', () => {
  const { dir, run } = renameFixture({}, fLines('x'), true);
  try {
    const result = run();
    assert.equal(result.status, 0, `${result.stderr}${result.stdout}`);
    assert.match(result.stdout ?? '', /edited 1/, result.stdout ?? '');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the summary gets the counts on the ok path only when set', () => {
  const { dir, env } = initFixture();
  try {
    gitFixture(dir, ['commit', '--allow-empty', '-m', 'empty'], env);
    const base = gitFixture(dir, ['rev-parse', 'HEAD'], env);
    const summary = path.join(dir, 'summary.txt');
    writeFileSync(summary, 'pre\n');
    const ok = runHygiene(dir, childEnv({ HYGIENE_BASE: base, GITHUB_STEP_SUMMARY: summary }));
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(readFileSync(summary, 'utf8'), 'pre\nmoved 0 glue 0 edited 0\n');
    const names = readdirSync(dir).sort();
    const unset = runHygiene(dir, childEnv({ HYGIENE_BASE: base }));
    assert.equal(unset.status, 0, unset.stderr);
    assert.deepEqual(readdirSync(dir).sort(), names);
    assert.equal(readFileSync(summary, 'utf8'), 'pre\nmoved 0 glue 0 edited 0\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the summary gets the counts when hits fail the scan', () => {
  const { dir, env } = initFixture();
  try {
    mkdirSync(path.join(dir, 'src'));
    writeFileSync(path.join(dir, 'src/a.rs'), 'fn f() {}\n');
    gitFixture(dir, ['add', '.'], env);
    gitFixture(dir, ['commit', '-m', 'base'], env);
    const base = gitFixture(dir, ['rev-parse', 'HEAD'], env);
    writeFileSync(path.join(dir, 'src/a.rs'), `fn f() { item${unwrap}); }\n`);
    gitFixture(dir, ['add', '.'], env);
    gitFixture(dir, ['commit', '-m', 'hit'], env);
    const summary = path.join(dir, 'summary.txt');
    writeFileSync(summary, 'pre\n');
    const result = runHygiene(dir, childEnv({ HYGIENE_BASE: base, GITHUB_STEP_SUMMARY: summary }));
    assert.equal(result.status, 1);
    assert.match(readFileSync(summary, 'utf8'), /moved 0 glue 0 edited 1/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a cast in a generated path gives no hit, in a control path one', () => {
  const { dir, env } = initFixture();
  try {
    const listed = 'src/generated.ts';
    const control = 'src/control.ts';
    const castLine = `export const value = input ${cast} string;\n`;
    mkdirSync(path.join(dir, 'src'));
    writeFileSync(path.join(dir, listed), 'export const listed = 1;\n');
    writeFileSync(path.join(dir, control), 'export const control = 1;\n');
    writeFileSync(path.join(dir, '.gitattributes'), `${listed} generated\n`);
    gitFixture(dir, ['add', '-A'], env);
    gitFixture(dir, ['commit', '-m', 'base'], env);
    const base = gitFixture(dir, ['rev-parse', 'HEAD'], env);
    writeFileSync(path.join(dir, listed), castLine);
    gitFixture(dir, ['add', '-A'], env);
    gitFixture(dir, ['commit', '-m', 'cast listed'], env);
    const onlyListed = runHygiene(dir, childEnv({ HYGIENE_BASE: base }));
    assert.equal(onlyListed.status, 0, onlyListed.stderr);
    writeFileSync(path.join(dir, control), castLine);
    gitFixture(dir, ['add', '-A'], env);
    gitFixture(dir, ['commit', '-m', 'cast control'], env);
    const both = runHygiene(dir, childEnv({ HYGIENE_BASE: base }));
    assert.match(both.stderr ?? '', new RegExp(`^${control}: as-unknown-as:`, 'm'));
    const listedHit = (both.stderr ?? '').split('\n').some((line) => line.startsWith(`${listed}:`));
    assert.equal(listedHit, false, both.stderr);
    writeFileSync(path.join(dir, '.gitattributes'), '');
    gitFixture(dir, ['add', '-A'], env);
    gitFixture(dir, ['commit', '-m', 'unlist'], env);
    const removed = runHygiene(dir, childEnv({ HYGIENE_BASE: base }));
    assert.match(removed.stderr ?? '', new RegExp(`^${listed}: as-unknown-as:`, 'm'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the allowlist keeps only compile-time type-test entries', () => {
  const entries = JSON.parse(readFileSync(`${repoRoot}/scripts/agent-hygiene/allowlist.json`, 'utf8'));
  assert.deepEqual(entries.map((entry) => entry.file).sort(), [
    'packages/core/tests/types/hook-names.test-d.ts',
    'packages/core/tests/types/hooks.test-d.ts',
    'packages/kit/tests/define-plugin.test-d.ts',
  ]);
  assert.ok(entries.every((entry) => entry.rule === 'ts-expect-error'));
});

const mockRule = viMock.slice(0, -1);

/**
 * @param {string} file
 * @param {string} rule
 */
function allowEntry(file, rule) {
  return { file, rule, reason: 'A fixture entry.', ticket: '#1' };
}

/**
 * @param {{ file: string, rule: string, reason: string, ticket: string }[]} entries
 * @returns {string[]} the allowlist file, as lines
 */
function allowlistLines(entries) {
  return JSON.stringify(entries, null, 2).split('\n');
}

test('a stale allowlist entry fails the check on a fixture repo', () => {
  const { dir, env } = initFixture();
  try {
    const entries = [allowEntry('src/a.test.ts', mockRule)];
    const base = commitFiles(dir, env, {
      'scripts/agent-hygiene/allowlist.json': allowlistLines(entries),
      'src/a.test.ts': [`${viMock}'x');`],
      'src/other.ts': ['export const other = 1;'],
    });
    commitFiles(dir, env, { 'src/other.ts': ['export const other = 2;'] });
    const live = runHygiene(dir, childEnv({ HYGIENE_BASE: base }));
    assert.equal(live.status, 0, live.stderr);

    commitFiles(dir, env, { 'src/a.test.ts': ['export const a = 1;'] });
    const stale = runHygiene(dir, childEnv({ HYGIENE_BASE: base }));
    assert.equal(stale.status, 1, stale.stdout);
    assert.match(stale.stderr ?? '', new RegExp(`^src/a.test.ts: ${mockRule.replace('.', '\\.')}: stale allowlist entry`, 'm'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a missing-file entry fails and an empty allowlist passes', () => {
  const { dir, env } = initFixture();
  try {
    const entries = [allowEntry('src/gone.test.ts', tsExpect.slice(1))];
    const base = commitFiles(dir, env, {
      'scripts/agent-hygiene/allowlist.json': allowlistLines(entries),
      'src/other.ts': ['export const other = 1;'],
    });
    commitFiles(dir, env, { 'src/other.ts': ['export const other = 2;'] });
    const missing = runHygiene(dir, childEnv({ HYGIENE_BASE: base }));
    assert.equal(missing.status, 1, missing.stdout);
    assert.match(missing.stderr ?? '', /^src\/gone\.test\.ts: ts-expect-error: stale allowlist entry/m);

    commitFiles(dir, env, { 'scripts/agent-hygiene/allowlist.json': ['[]'] });
    const empty = runHygiene(dir, childEnv({ HYGIENE_BASE: base }));
    assert.equal(empty.status, 0, empty.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
