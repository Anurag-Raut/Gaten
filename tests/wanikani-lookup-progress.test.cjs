/**
 * The lookup progress rules, against the real `lookupProgressModel` module: which group draws how many
 * pips, what draws nothing, what a screen reader is told, which text is worth asking the device about,
 * and when the kanji page says how old the local copy is. The module imports nothing.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');

function loadTypeScript(relativePath) {
  const source = fs.readFileSync(path.join(root, relativePath), 'utf8');
  const javascript = ts.transpileModule(source, {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020},
  }).outputText;
  const module = {exports: {}};
  new vm.Script(`(function (require, module, exports) { ${javascript}\n})`, {filename: relativePath})
    .runInThisContext()(() => {
      throw new Error(`Unexpected import: ${relativePath}`);
    }, module, module.exports);
  return module.exports;
}

const m = loadTypeScript('src/rn/ui/wanikani/lookupProgressModel.ts');

test('the pips follow the Analytics SRS groups, strongest last', () => {
  assert.deepEqual(
    ['apprentice', 'guru', 'master', 'enlightened', 'burned'].map(m.filledPips),
    [1, 2, 3, 4, 5],
  );
  assert.deepEqual(Array.from(m.PIP_STRENGTHS), [0.2, 0.4, 0.6, 0.8, 1]);
  assert.equal(m.pipStrength(0, 3), 0.2);
  assert.equal(m.pipStrength(2, 3), 0.6);
  assert.equal(m.pipStrength(3, 3), 0, 'an unfilled pip has no strength');
});

test('a waiting lesson is outlines only; locked and unknown draw nothing', () => {
  assert.equal(m.filledPips('lesson'), 0);
  assert.equal(m.showsMark('lesson'), true);
  assert.equal(m.showsMark('locked'), false);
  assert.equal(m.showsMark('none'), false);
  assert.equal(m.showsMark('burned'), true);
});

test('every mark has words: the label never depends on colour', () => {
  assert.equal(m.progressLabel('guru'), 'Guru');
  assert.equal(m.progressLabel('lesson'), 'Lesson pending');
  assert.equal(m.markDescription('burned'), 'WaniKani: Burned');
  assert.equal(m.describeWithProgress('Open 猫', 'master'), 'Open 猫. WaniKani: Master');
  assert.equal(m.describeWithProgress('Open 猫', 'locked'), 'Open 猫');
  assert.equal(m.describeWithProgress('Open 猫', undefined), 'Open 猫');
});

test('only text with an ideograph is worth asking about', () => {
  assert.equal(m.hasIdeograph('食べる'), true);
  assert.equal(m.hasIdeograph('たべる'), false);
  assert.equal(m.hasIdeograph('neko'), false);
  assert.equal(m.hasIdeograph('𠮷'), true, 'a supplementary-plane kanji counts');
  assert.deepEqual(m.ideographsOf('食べ食物'), ['食', '物']);
  assert.deepEqual(m.lookupRequests('たべる', []), []);
  assert.deepEqual(m.lookupRequests('食べる', ['食']), [
    {kind: 'word', text: '食べる'},
    {kind: 'kanji', text: '食'},
  ]);
  assert.deepEqual(m.lookupRequests(null, ['物']), [{kind: 'kanji', text: '物'}]);
  assert.equal(m.requestKey({kind: 'kanji', text: '食'}), 'kanji:食');
});

test('a copy more than a day old is marked stale, and says when it is from', () => {
  const now = Date.UTC(2026, 11, 2, 12, 0, 0);
  assert.equal(m.isStale(null, now), false, 'never synced is not stale, it is absent');
  assert.equal(m.isStale(now - 23 * 3600 * 1000, now), false);
  assert.equal(m.isStale(now - 25 * 3600 * 1000, now), true);
  assert.equal(m.statusLine('guru', now - 3600 * 1000, now), 'WaniKani: Guru');
  const old = now - 48 * 3600 * 1000;
  const line = m.statusLine('guru', old, now);
  assert.match(line, /^WaniKani: Guru · as of \d{1,2} (Nov|Dec), \d\d:\d\d$/);
  assert.equal(m.statusLine('none', old, now), null, 'nothing honest to say for an untracked kanji');
  assert.equal(m.statusLine('locked', null, now), 'WaniKani: Locked');
});
