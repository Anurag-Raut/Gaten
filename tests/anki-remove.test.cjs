/**
 * Removing a word from Anki, against the real `useAnkiExport` store and `removalCopy` module: the
 * add → remove → add walk, the guards a removal runs under, and what the confirmation says.
 */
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
  new vm.Script(`(function (require, module, exports, setTimeout) { ${javascript}\n})`, {filename: relativePath})
    .runInThisContext()(mockedRequire, module, module.exports, (run) => {
      timers.push(run);
    });
  return module.exports;
}

let timers = [];
const entry = {id: 1, primary: '食べる', kana: ['たべる'], glosses: ['to eat'], pos: []};
const note = {noteId: 100, expression: '食べる', reading: 'たべる', decks: ['Gaten'], cardCount: 1};
const planOf = (notes, extra = {}) => ({
  noteTypeName: 'Gaten', matchField: 'Expression', userNoteType: false, notes, keptMatches: 0, ...extra,
});

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return {promise, resolve, reject};
}

/** A store over a fake AnkiDroid holding `notes`; `calls` records what was asked to be deleted. */
function load() {
  timers = [];
  const anki = {
    notes: [], deck: 'Gaten', calls: [], plan: null, remove: null, kept: false,
  };
  const bridge = {
    status: async () => 'ready',
    getPreferences: async () => ({deckName: anki.deck, tags: '', modelId: null, modelFields: [], fieldSources: [], front: '', back: '', css: ''}),
    isDuplicate: async () => anki.notes.length > 0 || anki.kept,
    addNote: async () => { anki.notes = [note]; return 'added'; },
    removalPlan: async () => (anki.plan ? anki.plan() : planOf(anki.notes)),
    removeNotes: async (card, ids) => {
      anki.calls.push(Array.from(ids));
      if (anki.remove) await anki.remove();
      anki.notes = [];
    },
  };
  const store = loadTypeScript('src/rn/ui/search/useAnkiExport.ts', (name) => {
    if (name === 'react') return {useSyncExternalStore: () => undefined};
    if (name === '../../native/GatenAnki') return bridge;
    if (name === '../../native/GatenHaptics') return {play: async () => {}};
    throw new Error(`Unexpected import: ${name}`);
  });
  return {store, anki, kind: () => store.exportStateFor(entry.id).kind, state: () => store.exportStateFor(entry.id)};
}

const flush = () => new Promise((resolve) => setImmediate(resolve));
const finishCelebration = () => timers.splice(0).forEach((run) => run());

test('add, confirm, remove, add again', async () => {
  const {store, anki, kind, state} = load();
  await store.addToAnki(entry);
  assert.equal(kind(), 'done');
  await store.requestRemoval(entry);
  assert.equal(state().confirm, undefined, 'no removal while the Added cue is up');
  finishCelebration();

  await store.requestRemoval(entry);
  assert.equal(state().confirm.notes.length, 1);
  assert.deepEqual(anki.calls, [], 'asking deletes nothing');

  await store.confirmRemoval(entry);
  assert.equal(kind(), 'idle');
  assert.deepEqual(anki.calls, [[100]]);

  await store.addToAnki(entry);
  assert.equal(kind(), 'done');
});

test('cancel deletes nothing and keeps Remove', async () => {
  const {store, anki, state} = load();
  anki.notes = [note];
  await store.prepareExport(entry);
  await store.requestRemoval(entry);
  store.cancelRemoval(entry.id);
  assert.equal(state().kind, 'done');
  assert.equal(state().confirm, undefined);
  await store.confirmRemoval(entry);
  assert.deepEqual(anki.calls, []);
});

test('a removal under way refuses a second tap, an add and a re-check, and wins over a settings change', async () => {
  const {store, anki, kind} = load();
  anki.notes = [note];
  await store.prepareExport(entry);
  await store.requestRemoval(entry);
  const gate = deferred();
  anki.remove = () => gate.promise;
  const running = store.confirmRemoval(entry);
  assert.equal(kind(), 'removing');
  await store.confirmRemoval(entry);
  await store.requestRemoval(entry);
  await store.addToAnki(entry);
  anki.deck = 'Other';
  await store.refreshAnkiStatus();
  await store.prepareExport(entry);
  await flush();
  assert.equal(kind(), 'removing');
  assert.deepEqual(anki.calls, [[100]]);
  gate.resolve();
  await running;
  assert.equal(kind(), 'idle');
});

test('a failed removal keeps Remove with the reason, and can be retried', async () => {
  const {store, anki, state} = load();
  anki.notes = [note];
  await store.prepareExport(entry);
  await store.requestRemoval(entry);
  anki.remove = async () => { throw new Error('Could not remove the word from Anki'); };
  await store.confirmRemoval(entry);
  assert.equal(state().kind, 'done');
  assert.equal(state().removeError, 'Could not remove the word from Anki');
  anki.remove = null;
  await store.requestRemoval(entry);
  await store.confirmRemoval(entry);
  assert.equal(state().kind, 'idle');
});

test('a failed read of the notes reports it and deletes nothing', async () => {
  const {store, anki, state} = load();
  anki.notes = [note];
  await store.prepareExport(entry);
  anki.plan = async () => { throw new Error('Anki denied access'); };
  await store.requestRemoval(entry);
  assert.equal(state().removeError, 'Anki denied access');
  assert.deepEqual(anki.calls, []);
});

test('a word already gone from Anki goes back to Add', async () => {
  const {store, anki, kind} = load();
  anki.notes = [note];
  await store.prepareExport(entry);
  anki.notes = [];
  await store.requestRemoval(entry);
  assert.equal(kind(), 'idle');
});

test('another word on the same first field is never sent for deletion', async () => {
  const {store, anki, state} = load();
  anki.notes = [note];
  await store.prepareExport(entry);
  anki.plan = async () => planOf([], {keptMatches: 1});
  await store.requestRemoval(entry);
  await store.confirmRemoval(entry);
  assert.deepEqual(anki.calls, []);
  assert.equal(state().confirm.keptMatches, 1);
});

test('when a match is kept, the word still reads as in Anki after removal', async () => {
  const {store, anki, state} = load();
  anki.notes = [note];
  anki.kept = true;
  await store.prepareExport(entry);
  anki.plan = async () => planOf([note], {keptMatches: 1});
  await store.requestRemoval(entry);
  await store.confirmRemoval(entry);
  assert.equal(state().kind, 'done');
  assert.equal(state().outcome, 'duplicate');
});

const {removalCopy} = loadTypeScript('src/rn/ui/search/removalCopy.ts');

test('the confirmation says what goes, from which decks, and how it was matched', () => {
  const copy = removalCopy(planOf([note, {...note, noteId: 101, decks: ['Core'], cardCount: 2}]));
  assert.match(copy.body, /2 notes \(3 cards\) and the review history/);
  assert.deepEqual(Array.from(copy.notes), ['食べる（たべる） · deck Gaten', '食べる（たべる） · deck Core']);
  assert.match(copy.footnotes[0], /“Expression” field of the “Gaten” note type, in all decks/);
  assert.equal(copy.footnotes.length, 1);
  assert.equal(copy.confirmLabel, 'Remove');
});

test('a chosen note type warns about hand-made notes, and kept matches are named', () => {
  const copy = removalCopy(planOf([note], {userNoteType: true, keptMatches: 2}));
  assert.ok(copy.footnotes.some((line) => /notes you made yourself/.test(line)));
  assert.ok(copy.footnotes.some((line) => /2 other matches .* kept/.test(line)));
});

test('with nothing safe to delete there is no confirm action', () => {
  const copy = removalCopy(planOf([], {keptMatches: 1}));
  assert.equal(copy.confirmLabel, null);
});
