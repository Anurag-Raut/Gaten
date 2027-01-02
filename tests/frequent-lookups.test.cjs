const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');

function loadTypeScript(relativePath, mockedRequire = () => ({})) {
  const source = fs.readFileSync(path.join(root, relativePath), 'utf8');
  const javascript = ts.transpileModule(source, {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020},
  }).outputText;
  const module = {exports: {}};
  const run = new vm.Script(`(function (require, module, exports) { ${javascript}\n})`, {
    filename: relativePath,
  }).runInThisContext();
  run(mockedRequire, module, module.exports);
  return module.exports;
}

const model = loadTypeScript('src/rn/ui/search/frequentLookups.ts');

test('the count chip shows from the second lookup', () => {
  assert.equal(model.lookupCountText(null), null);
  assert.equal(model.lookupCountText(1), null);
  assert.equal(model.lookupCountText(2), '2 lookups · 30 days');
  assert.equal(model.lookupCountText(5), '5 lookups · 30 days');
});

test('the count chip reads out as a sentence', () => {
  assert.equal(model.lookupCountLabel(5), 'Looked up 5 times in the last 30 days');
});

test('selection skips words already in Anki and keeps the first five', async () => {
  const rows = Array.from({length: 15}, (_, index) => ({id: index + 1}));
  const inAnki = new Set([1, 3, 4]);
  const kept = await model.selectFrequent(rows, async (row) => inAnki.has(row.id));
  assert.deepEqual(kept.map((row) => row.id), [2, 5, 6, 7, 8]);
});

test('selection stops asking Anki once five are kept', async () => {
  const rows = Array.from({length: 15}, (_, index) => ({id: index + 1}));
  const asked = [];
  await model.selectFrequent(rows, async (row) => {
    asked.push(row.id);
    return false;
  });
  assert.deepEqual(asked, [1, 2, 3, 4, 5]);
});

test('without AnkiDroid nothing is skipped', async () => {
  const rows = Array.from({length: 8}, (_, index) => ({id: index + 1}));
  const kept = await model.selectFrequent(rows, null);
  assert.deepEqual(kept.map((row) => row.id), [1, 2, 3, 4, 5]);
});

test('a failed duplicate check keeps the word', async () => {
  const rows = [{id: 1}, {id: 2}];
  const kept = await model.selectFrequent(rows, async (row) => {
    if (row.id === 1) throw new Error('provider gone');
    return true;
  });
  assert.deepEqual(kept.map((row) => row.id), [1]);
});

test('fewer candidates than five keeps what qualifies', async () => {
  const kept = await model.selectFrequent([{id: 1}, {id: 2}], async () => false);
  assert.equal(kept.length, 2);
});

test('Undo of an add deletes only notes created since the press', () => {
  assert.deepEqual(model.notesAddedSince([{noteId: 2000}, {noteId: 2500}], 2000), [2000, 2500]);
  assert.equal(model.notesAddedSince([{noteId: 1999}, {noteId: 2500}], 2000), null);
  assert.deepEqual(model.notesAddedSince([], 2000), []);
});
