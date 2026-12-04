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
  const run = new vm.Script(`(function (require, module, exports) { ${javascript}\n})`, {
    filename: relativePath,
  }).runInThisContext();
  run(() => {
    throw new Error(`Unexpected import: ${relativePath}`);
  }, module, module.exports);
  return module.exports;
}

const {splitAnkiSenses, capitaliseGloss} = loadTypeScript('src/rn/ui/reference/anki-senses.ts');

test('splits the 襲う JMdict gloss string into three senses', () => {
  assert.deepEqual(
    splitAnkiSenses(
      'to attack, to assail, to make an assault, to strike, to hunt down; to succeed (someone in a post, role, etc.); to make a sudden visit',
    ),
    [
      'to attack, to assail, to make an assault, to strike, to hunt down',
      'to succeed (someone in a post, role, etc.)',
      'to make a sudden visit',
    ],
  );
});

test('keeps semicolons inside parentheses, full-width parentheses, and square brackets as one sense', () => {
  assert.deepEqual(splitAnkiSenses('to scoop up (and remove; sand, earth, etc.)'), [
    'to scoop up (and remove; sand, earth, etc.)',
  ]);
  assert.deepEqual(splitAnkiSenses('meaning （note; detail）; second meaning [tag; sub]'), [
    'meaning （note; detail）',
    'second meaning [tag; sub]',
  ]);
});

test('splits newline-separated custom notes and drops empty segments', () => {
  assert.deepEqual(
    splitAnkiSenses('first line (a; b)\n\n  second line; third line  \r\n  ; '),
    ['first line (a; b)', 'second line', 'third line'],
  );
});

test('keeps a single comma-separated line as one sense', () => {
  assert.deepEqual(splitAnkiSenses('to attack, to assail'), ['to attack, to assail']);
});

test('returns an empty list for empty or whitespace-only input', () => {
  assert.deepEqual(splitAnkiSenses(''), []);
  assert.deepEqual(splitAnkiSenses('   \n  '), []);
});

test('capitaliseGloss uppercases only the first character', () => {
  assert.equal(capitaliseGloss('to attack, to assail'), 'To attack, to assail');
  assert.equal(capitaliseGloss(''), '');
});
