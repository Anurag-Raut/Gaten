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
  run(() => ({}), module, module.exports);
  return module.exports;
}

const {wordUsesKunyomi} = loadTypeScript('src/rn/ui/wanikani/kunyomiMnemonics.ts');

test('a kunyomi matches only the component kanji read that way in the word', () => {
  const word = '貫き通す';
  const readings = ['つらぬきとおす'];
  assert.equal(wordUsesKunyomi(word, readings, '貫', 'つらぬ'), true);
  assert.equal(wordUsesKunyomi(word, readings, '通', 'とお'), true);
  assert.equal(wordUsesKunyomi(word, readings, '通', 'かよ'), false);
});

test('a word without kana matches no kunyomi', () => {
  assert.equal(wordUsesKunyomi('明日', ['あした'], '明', 'あ'), false);
  assert.equal(wordUsesKunyomi('明日', ['あした'], '日', 'ひ'), false);
});
