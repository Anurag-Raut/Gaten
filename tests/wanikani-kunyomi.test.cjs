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

const {kanjiReadingPills, quizReadingGroups, wordReadingPills, wordUsesKunyomi} = loadTypeScript('src/rn/ui/wanikani/kunyomiMnemonics.ts');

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

const entry = (kunyomi, word, reading) => ({kunyomi, word, reading, mnemonic: `${word} note`});
const TOORU = entry('とお', '通る', 'とおる');
const KAYOU = entry('かよ', '通う', 'かよう');

test('each reading carries its own mnemonic, or none', () => {
  const groups = [
    {type: 'onyomi', readings: ['つう', 'つ']},
    {type: 'kunyomi', readings: ['とお', 'かよ']},
  ];
  const pills = kanjiReadingPills(groups, 'onyomi', 'own note', [TOORU]).flat();
  assert.deepEqual(
    pills.map((pill) => [pill.glyph, pill.mnemonic, pill.from]),
    [
      ['つう', 'own note', undefined],
      ['つ', null, undefined],
      ['とお', '通る note', '通る（とおる）'],
      ['かよ', null, undefined],
    ]
  );
});

test('a mnemonic for a nanori is not given to an onyomi or kunyomi', () => {
  const groups = [{type: 'onyomi', readings: ['つう']}, {type: 'kunyomi', readings: ['とお']}];
  assert.deepEqual(kanjiReadingPills(groups, 'nanori', 'own note', []).flat().map((pill) => pill.mnemonic), [null, null]);
});

test('a quiz lists its accepted readings first', () => {
  const groups = quizReadingGroups({
    readings: ['とお'],
    readingType: 'kunyomi',
    otherReadings: [
      {reading: 'つう', type: 'onyomi'},
      {reading: 'みち', type: 'nanori'},
      {reading: 'かよ', type: 'kunyomi'},
    ],
  });
  assert.deepEqual(groups, [
    {type: 'kunyomi', readings: ['とお', 'かよ']},
    {type: 'onyomi', readings: ['つう']},
  ]);
});

test('a word offers the words that teach its kunyomi, and never itself', () => {
  const entries = {貫: [entry('つらぬ', '貫く', 'つらぬく')], 通: [TOORU, KAYOU]};
  const glyphs = (word, reading) => wordReadingPills(word, [reading], entries).map((pill) => pill.glyph);
  assert.deepEqual(glyphs('貫き通す', 'つらぬきとおす'), ['貫く', '通る']);
  assert.deepEqual(glyphs('通る', 'とおる'), []);
});
