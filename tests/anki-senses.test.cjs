const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');

function loadTypeScript(relativePath, mockedRequire) {
  const source = fs.readFileSync(path.join(root, relativePath), 'utf8');
  const javascript = ts.transpileModule(source, {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020},
  }).outputText;
  const module = {exports: {}};
  const run = new vm.Script(`(function (require, module, exports) { ${javascript}\n})`, {
    filename: relativePath,
  }).runInThisContext();
  run(
    mockedRequire ??
      (() => {
        throw new Error(`Unexpected import: ${relativePath}`);
      }),
    module,
    module.exports,
  );
  return module.exports;
}

const {splitAnkiSenses, splitAnkiMeanings, capitaliseGloss} = loadTypeScript(
  'src/rn/ui/reference/anki-senses.ts',
  (name) => {
    if (name === '../search/meaningList') {
      return loadTypeScript('src/rn/ui/search/meaningList.ts');
    }
    throw new Error(`Unexpected import: ${name}`);
  },
);

test('flattens 訓練 into four capitalised rows', () => {
  assert.deepEqual(splitAnkiMeanings('Training, drill, practice, discipline'), [
    'Training',
    'Drill',
    'Practice',
    'Discipline',
  ]);
});

test('flattens 襲う into seven rows while keeping parenthetical commas intact', () => {
  assert.deepEqual(
    splitAnkiMeanings(
      'to attack, to assail, to make an assault, to strike, to hunt down; to succeed (someone in a post, role, etc.); to make a sudden visit',
    ),
    [
      'To attack',
      'To assail',
      'To make an assault',
      'To strike',
      'To hunt down',
      'To succeed (someone in a post, role, etc.)',
      'To make a sudden visit',
    ],
  );
});

test('deduplicates flattened meanings case-insensitively while preserving order', () => {
  assert.deepEqual(
    splitAnkiMeanings('Training, drill; training, Practice, DRILL, study'),
    ['Training', 'Drill', 'Practice', 'Study'],
  );
});

test('flattens newline-separated custom notes and keeps bracketed commas and semicolons intact', () => {
  assert.deepEqual(
    splitAnkiMeanings(
      'first note (a, b; c), second note\n\n  third note [x, y]; fourth note  \r\n  ; ',
    ),
    ['First note (a, b; c)', 'Second note', 'Third note [x, y]', 'Fourth note'],
  );
});

test('splitAnkiSenses splits on depth-0 semicolons and newlines while keeping bracketed semicolons intact', () => {
  assert.deepEqual(splitAnkiSenses('to scoop up (and remove; sand, earth, etc.)'), [
    'to scoop up (and remove; sand, earth, etc.)',
  ]);
  assert.deepEqual(splitAnkiSenses('meaning （note; detail）; second meaning [tag; sub]'), [
    'meaning （note; detail）',
    'second meaning [tag; sub]',
  ]);
});

test('returns an empty list for empty or whitespace-only input', () => {
  assert.deepEqual(splitAnkiMeanings(''), []);
  assert.deepEqual(splitAnkiMeanings('   \n  '), []);
  assert.deepEqual(splitAnkiSenses(''), []);
  assert.deepEqual(splitAnkiSenses('   \n  '), []);
});

test('capitaliseGloss uppercases only the first character', () => {
  assert.equal(capitaliseGloss('to attack, to assail'), 'To attack, to assail');
  assert.equal(capitaliseGloss(''), '');
});
