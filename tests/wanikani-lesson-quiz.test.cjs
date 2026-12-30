/**
 * The lesson quiz as a queue: a wrong answer stops on its card, its prompt comes back later, each
 * subject is started once when all its parts have passed, the place survives the app closing, and
 * the review's nudges apply. The real review store over mocked bridges.
 */
const test = require('node:test');
const {assert, loadTypeScript, loadReviewStore, item, until, openReviews, session} = require('./wanikani-session-harness.cjs');

const steps = loadTypeScript('src/rn/ui/review/wanikani-lesson-steps.ts');
const nudges = loadTypeScript('src/rn/ui/review/review-session.ts');
const cue = loadTypeScript('src/rn/ui/review/wanikani-cue.ts', () => ({}));
const {deriveWaniKaniHub} = loadTypeScript('src/rn/ui/review/wanikani-hub-model.ts', (name) =>
  name === './review-store' ? {LESSON_BATCH_SIZE: 5} : {},
);
const {romajiToHiragana} = loadTypeScript('src/rn/ui/review/wanikani-romaji.ts');

/** A kanji lesson read "r<id>" in meaning and やま in reading, unless the case says otherwise. */
function lessonItem(id, patch = {}) {
  return {
    assignmentId: id + 1000, subjectId: id, type: 'kanji', characters: '山', level: 1,
    meanings: ['mountain'], primaryMeaning: 'mountain', readings: ['やま'], primaryReading: 'やま',
    readingType: 'kunyomi', otherReadings: [{reading: 'さん', type: 'onyomi'}],
    meaningMnemonic: '', readingMnemonic: '', components: [], relatedWords: [], contextSentences: [],
    ...patch,
  };
}

/** The store at the first quiz prompt of a batch of [items]. */
async function openQuiz(items, wk = {}) {
  const starts = [];
  const saves = [];
  const loaded = loadReviewStore({
    isConfigured: async () => true,
    refreshStats: async () => ({
      status: 'available',
      snapshot: {dueNow: 0, lessonsNow: 9, nextReviewAt: null, fetchedAt: 0, forecast: []},
      cached: false, stale: false,
    }),
    readingAnswer: async (typed) => typed,
    lessonsQueue: async (budget, except = []) =>
      except.length > 0 ? {status: 'empty'} : {status: 'available', items, batchSize: items.length},
    queueLessonStart: async (id) => { starts.push(id); return {status: 'queued'}; },
    saveLessonProgress: async (progress) => { saves.push(progress); return true; },
    ...wk,
  });
  const store = loaded.reviewStore;
  store.openWaniKani();
  await until(() => store.getState().step.kind === 'wkHome' && !store.getState().busy && !store.getState().step.refreshing, 'hub');
  store.startLessons();
  await until(() => store.getState().step.kind === 'wkLesson' && !store.getState().busy, 'lesson');
  const real = Math.random;
  Math.random = () => 0.9999; // keeps the quiz in subject order
  try {
    while (session(store).phase === 'teaching') store.lessonNext();
  } finally {
    Math.random = real;
  }
  return {store, starts, saves, module: loaded};
}

const ids = (s) => s.queue.map((p) => `${s.batch[p.index].subjectId}:${p.part[0]}`);
const idle = (store) => !store.getState().busy;

async function answer(store, text) {
  const before = session(store);
  store.lessonEntry(text);
  store.lessonCheck();
  await until(() => {
    const step = store.getState().step;
    if (step.kind !== 'wkLesson') return true;
    const s = step.session;
    return idle(store) && s.phase !== 'starting' && (s.turn !== before.turn || s.phase !== 'quizzing' || s.entryRefused);
  }, `answer ${text}`);
}

const right = (store) => answer(store, session(store).part === 'meaning' ? 'mountain' : 'やま');
const wrong = (store) => answer(store, session(store).part === 'meaning' ? 'river' : 'かわ');

test('a missed prompt moves two back, to the end when fewer remain, or stays when alone', () => {
  const requeue = (order) => steps.requeueMissed(
    order.split(' ').map((name) => ({index: name.charCodeAt(0), part: name.length > 1 ? 'reading' : 'meaning'})),
  ).map(({index, part}) => String.fromCharCode(index) + (part === 'reading' ? "'" : '')).join(' ');
  assert.equal(requeue('a b c d e'), 'b c a d e');
  assert.equal(requeue('a b'), 'b a');
  assert.equal(requeue('a'), 'a');
  assert.equal(requeue("a b a' c d"), "b a' c a d", 'not right after its own reading');
  assert.equal(requeue("a b c a' d e"), "b c a' d a e", 'not right before its own reading');
  assert.equal(requeue("a b c a'"), "b a c a'", 'sooner when every later place is beside it');
  assert.equal(requeue("a b a'"), "b a' a", 'beside it when nothing else is left');
  assert.deepEqual(steps.requeueMissed([]), []);
});

test('the quiz asks each subject its meaning and its reading, or the meaning alone without one', async () => {
  const {store} = await openQuiz([lessonItem(1), lessonItem(2, {type: 'radical', readings: []}), lessonItem(3, {type: 'kana_vocabulary', readings: []})]);
  assert.deepEqual(ids(session(store)), ['1:m', '1:r', '2:m', '3:m']);
});

test('a wrong answer is held, read-only, until Continue moves its prompt back', async () => {
  const {store, starts} = await openQuiz([lessonItem(1), lessonItem(2)]);
  const before = session(store);
  await wrong(store);
  const held = session(store);
  assert.equal(held.phase, 'reviewed');
  assert.equal(held.entry, 'river');
  assert.equal(held.feedback.text, 'Incorrect');
  assert.equal(held.incorrectMeaning, 1);
  assert.deepEqual(ids(held), ids(before), 'the card does not change until Continue');
  assert.equal(cue.lessonCue({...before, entry: 'river'}, held).tone, 'wrong');

  store.lessonEntry('mountain');
  store.lessonCheck();
  assert.strictEqual(session(store), held, 'no edit and no recheck while held');

  store.lessonContinue();
  const next = session(store);
  assert.equal(next.phase, 'quizzing');
  assert.equal(next.entry, '');
  assert.equal(next.feedback, null);
  assert.deepEqual(ids(next), ['1:r', '2:m', '1:m', '2:r']);
  assert.equal(next.doneParts, before.doneParts);
  assert.equal(cue.lessonCue(held, next), null, 'Continue is silent');
  assert.deepEqual(starts, []);
});

test('the only prompt left is asked again at once, on a fresh card', async () => {
  const {store} = await openQuiz([lessonItem(1, {readings: []})]);
  const turn = session(store).turn;
  await wrong(store);
  store.lessonContinue();
  assert.deepEqual(ids(session(store)), ['1:m']);
  assert.equal(session(store).phase, 'quizzing');
  assert.ok(session(store).turn > turn);
});

test('a missed reading re-queues only the reading, and each subject is started once', async () => {
  const {store, starts} = await openQuiz([lessonItem(1), lessonItem(2)]);
  const meaning = session(store);
  await right(store);
  assert.equal(cue.lessonCue(meaning, session(store)).tone, 'right');
  await wrong(store); // 1's reading
  store.lessonContinue();
  assert.deepEqual(ids(session(store)), ['2:m', '2:r', '1:r']);
  assert.deepEqual(session(store).done[0], {meaning: true, reading: false});
  await right(store);
  assert.deepEqual(starts, [], 'a subject with a part owed is not started');
  await right(store);
  await until(() => session(store).queue.length === 1, 'subject 2 started');
  assert.deepEqual(starts, [1002]);
  assert.deepEqual(ids(session(store)), ['1:r']);
  await right(store);
  await until(() => store.getState().step.kind === 'wkHome', 'finished');
  assert.deepEqual(starts, [1002, 1001]);
});

test('progress and the count only move on passed prompts and never back', async () => {
  const {store} = await openQuiz([lessonItem(1), lessonItem(2), lessonItem(3, {readings: []})]);
  const left = (s) => new Set(s.queue.map((p) => p.index)).size;
  let parts = session(store).doneParts;
  let finished = 3 - left(session(store));
  const script = [wrong, right, wrong, right, right, wrong, right, right, right, right];
  for (const act of script) {
    if (store.getState().step.kind !== 'wkLesson') break;
    await act(store);
    if (store.getState().step.kind !== 'wkLesson') break;
    if (session(store).phase === 'reviewed') {
      assert.equal(session(store).doneParts, parts, 'a miss moves nothing');
      store.lessonContinue();
    }
    const now = session(store);
    assert.ok(now.doneParts >= parts);
    assert.ok(3 - left(now) >= finished);
    parts = now.doneParts;
    finished = 3 - left(now);
  }
  assert.equal(store.getState().step.kind, 'wkHome');
});

test('the quiz resumes exactly, and closing on a wrong answer does not undo the miss', async () => {
  const items = [lessonItem(1), lessonItem(2), lessonItem(3)];
  const {store, saves, module} = await openQuiz(items);
  await right(store); // 1 meaning
  await wrong(store); // 1 reading
  const saved = saves.at(-1);
  assert.deepEqual(saved.queue.map((p) => `${p.subjectId}:${p.part[0]}`), ['2:m', '2:r', '1:r', '3:m', '3:r']);
  assert.deepEqual(saved.done, [{subjectId: 1, part: 'meaning'}]);
  assert.equal(saved.phase, 'quizzing');
  assert.equal(saved.quizIndex, 1);
  assert.equal(saved.part, 'meaning');
  assert.equal(saved.startPending, false);

  const restored = module.restoreLessonSession(items, saved, 0);
  store.lessonContinue();
  const live = session(store);
  assert.deepEqual(ids(restored), ids(live));
  assert.deepEqual(restored.done, live.done);
  assert.equal(restored.doneParts, live.doneParts);
  assert.equal(restored.incorrectReading, 1);
  assert.equal(restored.phase, 'quizzing');

  // A subject started elsewhere is dropped from the batch; its prompts go with it.
  const without = module.restoreLessonSession([items[0], items[2]], {...saved, subjectIds: [1, 3], quizIndex: 1}, 0);
  assert.deepEqual(ids(without), ['1:r', '3:m', '3:r']);

  // A damaged record can never skip a question.
  const damaged = module.restoreLessonSession(items, {...saved, queue: [{subjectId: 3, part: 'reading'}], done: []}, 0);
  assert.equal(damaged.queue.length, 6);
});

test('a record from before the queue resumes from its position', async () => {
  const items = [lessonItem(1), lessonItem(2, {readings: []}), lessonItem(3)];
  const {module} = await openQuiz(items);
  const old = {
    subjectIds: [1, 2, 3], phase: 'quizzing', teachIndex: 2, teachStep: 0, quizIndex: 2,
    part: 'meaning', incorrectMeaning: 0, incorrectReading: 0, startPending: false,
  };
  for (const progress of [old, {...old, queue: [], done: []}]) {
    const restored = module.restoreLessonSession(items, progress, 0);
    assert.deepEqual(ids(restored), ['3:m', '3:r']);
    assert.deepEqual(restored.done, [
      {meaning: true, reading: true}, {meaning: true, reading: false}, {meaning: false, reading: false},
    ]);
  }
});

test('a pending start survives a restart as one to send again', async () => {
  const items = [lessonItem(1), lessonItem(2)];
  let settle;
  const {store, saves, module} = await openQuiz(items, {queueLessonStart: () => new Promise((r) => { settle = r; })});
  await right(store);
  store.lessonEntry('やま');
  store.lessonCheck();
  await until(() => session(store).phase === 'starting' && idle(store), 'starting');
  const restored = module.restoreLessonSession(items, saves.at(-1), 0);
  assert.equal(restored.phase, 'startFailed');
  assert.equal(restored.quizIndex, 0);
  assert.equal(restored.part, 'reading');
  assert.equal(module.savedLessonOf(restored).startPending, true);
  settle({status: 'queued'});
});

test('the hub counts the subjects still owed, in memory and from the device', async () => {
  const {store, saves} = await openQuiz([lessonItem(1), lessonItem(2)]);
  await wrong(store);
  const hub = {
    kind: 'wkHome', summary: {dueNow: 0, lessonsNow: 2, sync: 'fresh', fetchedAt: 0}, failed: false, failure: null,
    connection: 'connected', refreshing: false, lessonsLocked: false, pausedReview: null, reviewFailure: null,
    lessonFailure: null, learningPreferences: {dailyLimit: 15, learnedToday: 0},
  };
  const [, paused] = deriveWaniKaniHub({...hub, pausedLesson: session(store)}, 0);
  assert.equal(paused.trailing.value, '2');
  const [, saved] = deriveWaniKaniHub({...hub, pausedLesson: null, lessonOverview: {paused: false, saved: saves.at(-1)}}, 0);
  assert.equal(saved.trailing.value, '2');
});

test('lesson nudges refuse without counting or re-queueing', async () => {
  const {store} = await openQuiz([lessonItem(1)]);
  const refused = async (text, note) => {
    const before = session(store);
    await answer(store, text);
    const after = session(store);
    assert.equal(after.phase, 'quizzing', text);
    assert.equal(after.entryRefused, true, text);
    assert.equal(after.refusalText, note, text);
    assert.equal(after.entry, text, 'the field keeps what was typed');
    assert.equal(after.incorrectMeaning + after.incorrectReading, 0);
    assert.equal(after.turn, before.turn);
    assert.deepEqual(ids(after), ids(before));
    assert.equal(cue.lessonCue({...before, entry: text, entryRefused: false}, after).tone, 'wrong');
    store.lessonEntry('');
    assert.equal(session(store).entryRefused, false);
  };
  await refused('やま', "That's the reading. Type the meaning.");
  await right(store);
  await refused('山', 'Type the reading in kana.');
  await refused('qq1', null);
  await refused('さん', "We're looking for the kun'yomi");
  await refused('mountain'.slice(0, 4) + 'x', null);
});

test('n typed once before a vowel or y is nudged', () => {
  assert.equal(romajiToHiragana('konya', true), 'こにゃ');
  const note = 'Type “nn” for ん before a vowel or y.';
  assert.equal(nudges.nConversionNudge('こにゃ', ['こんや']), note);
  assert.equal(nudges.nConversionNudge('れない', ['れんあい']), note);
  assert.equal(nudges.nConversionNudge('こにゅうせんに', ['こんにゅうせんい']), null);
  assert.equal(nudges.nConversionNudge('しにんうち', ['しんいんうち']), note, 'one of two ん run together');
  assert.equal(nudges.nConversionNudge('こんや', ['こんや']), null);
  assert.equal(nudges.nConversionNudge('こにゃ', ['こにゃ', 'こんや']), null, 'an accepted answer is never nudged');
  assert.equal(nudges.nConversionNudge('こや', ['こんや']), null);
});

const tonight = {meanings: ['tonight'], primaryMeaning: 'tonight', readings: ['こんや'], primaryReading: 'こんや', otherReadings: []};
const taberu = {type: 'vocabulary', characters: '食べる', meanings: ['To Eat'], primaryMeaning: 'To Eat', readings: ['たべる'], primaryReading: 'たべる'};
/** What the field holds after [text] is typed into a reading prompt key by key. */
const typed = (text) => [...text].reduce((value, key) => romajiToHiragana(value + key), '');

for (const [label, subject, entry, note] of [
  ['n-conversion', tonight, typed('konya'), 'Type “nn” for ん before a vowel or y.'],
  ['English as the field converts it', taberu, typed('eat'), "That's the meaning. Type the reading."],
  ['English with its "to"', taberu, typed('to eat'), "That's the meaning. Type the reading."],
  ['English left as Latin', taberu, 'eat', "That's the meaning. Type the reading."],
]) {
  test(`${label} on a reading prompt is nudged in lessons and reviews`, async () => {
    const {store} = await openQuiz([lessonItem(1, subject)]);
    await answer(store, subject.meanings[0]);
    await answer(store, entry);
    assert.equal(session(store).refusalText, note);
    assert.equal(session(store).phase, 'quizzing');
    assert.equal(session(store).incorrectReading, 0);

    const reviews = await openReviews({reviewQueue: async () => ({status: 'available', items: [item(1, subject)]})});
    reviews.wkEntry(subject.meanings[0]);
    reviews.wkCheck();
    await until(() => session(reviews).phase === 'correct', 'meaning');
    reviews.wkContinue();
    reviews.wkEntry(entry);
    reviews.wkCheck();
    await until(() => session(reviews).entryRefused && idle(reviews), 'nudge');
    assert.equal(session(reviews).refusalText, note);
    assert.equal(session(reviews).incorrectReading, 0);
    assert.equal(session(reviews).phase, 'answering');
  });
}

test('a non-kana entry that is not English keeps the plain refusal, and wrong kana is still wrong', async () => {
  const {store} = await openQuiz([lessonItem(1, taberu)]);
  await answer(store, 'To Eat');
  await answer(store, typed('tabek'));
  assert.equal(session(store).entryRefused, true);
  assert.equal(session(store).refusalText, null);
  await answer(store, 'のむ');
  assert.equal(session(store).phase, 'reviewed');
  assert.equal(session(store).incorrectReading, 1);
});

test('the quiz is shuffled, and never asks both parts of a subject in a row when it can avoid it', () => {
  const batch = [1, 2, 3, 4, 5].map((id) => lessonItem(id, id === 3 ? {readings: []} : {}));
  const key = (prompt) => `${prompt.index}:${prompt.part}`;
  const all = steps.lessonQuizQueue(batch).map(key).sort();
  const orders = new Set();
  for (let run = 0; run < 200; run += 1) {
    const queue = steps.shuffledLessonQuiz(batch);
    assert.deepEqual(queue.map(key).sort(), all, 'every question once');
    assert.ok(queue.every((prompt, at) => at === 0 || prompt.index !== queue[at - 1].index));
    orders.add(queue.map(key).join());
  }
  assert.ok(orders.size > 100, 'no fixed pattern');
  assert.equal(steps.shuffledLessonQuiz([lessonItem(1)]).length, 2, 'one subject still asks both');
});

test('the progress line fills once while learning, then again from empty while quizzed', async () => {
  const items = [lessonItem(1), lessonItem(2)];
  const at = (patch) => steps.lessonProgress({
    batch: items, phase: 'teaching', teachIndex: 0, teachStep: 0,
    done: items.map(() => ({meaning: false, reading: false})), ...patch,
  });
  assert.equal(at({}), 0);
  assert.equal(at({teachStep: 1}), 0.25);
  assert.equal(at({teachIndex: 1}), 0.5, 'one of two cards learned');
  const {store} = await openQuiz(items);
  assert.equal(steps.lessonProgress(session(store)), 0, 'the quiz starts from empty');
  await right(store);
  assert.equal(steps.lessonProgress(session(store)), 0.25);
  await right(store);
  assert.equal(steps.lessonProgress(session(store)), 0.5, 'one of two cards quizzed');
});

/** A quiz over subject 1 whose queue answers [batches] in turn for the batches after it. */
async function openRun(batches, wk = {}) {
  const reads = [];
  const run = await openQuiz([lessonItem(1, {readings: []})], {
    lessonsQueue: async (budget, except = []) => {
      reads.push({budget, except});
      const items = reads.length === 1 ? [lessonItem(1, {readings: []})] : batches[reads.length - 2];
      return items == null ? {status: 'empty'} : {status: 'available', items, batchSize: 5};
    },
    ...wk,
  });
  return {...run, reads};
}
const kind = (store) => store.getState().step.kind;

test('a finished batch runs straight on into the next one, read ahead during its quiz', async () => {
  const {store, reads, starts} = await openRun([[lessonItem(2, {readings: []})]]);
  await until(() => reads.length === 2, 'read ahead');
  assert.deepEqual(reads[1], {budget: 14, except: [1001]}, 'the batch being quizzed is left out and spent');
  const seen = [];
  store.subscribe((state) => seen.push(state.step.kind));
  store.lessonEntry('mountain');
  store.lessonCheck();
  await until(() => kind(store) === 'wkLesson' && session(store).batch[0].subjectId === 2, 'next batch');
  assert.equal(session(store).phase, 'teaching');
  assert.ok(!seen.includes('wkHome'), 'the hub is never shown between batches');
  assert.deepEqual(starts, [1001]);
  store.lessonNext();
  store.lessonEntry('mountain');
  store.lessonCheck();
  await until(() => kind(store) === 'wkHome', 'the queue is empty');
  assert.deepEqual(starts, [1001, 1002]);
});

test('the run ends at the daily goal, at the Apprentice pause, and when the next batch cannot be read', async () => {
  const paused = {apprentice: 9, apprenticeLimit: 5, paused: true, batchSize: 5, saved: null};
  for (const label of ['goal', 'pause', 'offline']) {
    let done = false;
    const {store} = await openRun(label === 'offline' ? [] : [[lessonItem(2, {readings: []})]], {
      getLearningPreferences: async () => ({dailyLimit: label === 'goal' ? 1 : 15, learnedToday: Number(done)}),
      lessonOverview: async () => (label === 'pause' && done ? paused : null),
    });
    done = true;
    store.lessonEntry('mountain');
    store.lessonCheck();
    await until(() => kind(store) === 'wkHome', label);
    assert.equal(store.getState().step.pausedLesson, null, label);
  }
});

test('leaving while the next batch is still being read never brings the finished one back', async () => {
  let answer;
  const {store} = await openRun([], {
    lessonsQueue: async (budget, except = []) => except.length === 0
      ? {status: 'available', items: [lessonItem(1, {readings: []})], batchSize: 5}
      : new Promise((resolve) => { answer = resolve; }),
  });
  await until(() => answer != null, 'read ahead');
  store.lessonEntry('mountain');
  store.lessonCheck();
  await until(() => session(store).phase === 'starting' && idle(store), 'waiting');
  store.openWaniKani();
  await until(() => kind(store) === 'wkHome', 'hub');
  assert.equal(store.getState().step.pausedLesson, null);
  answer({status: 'available', items: [lessonItem(2)], batchSize: 5});
  for (let tick = 0; tick < 20; tick += 1) await Promise.resolve();
  assert.equal(kind(store), 'wkHome');
});

test('a read-ahead that failed is tried once more when the batch is done', async () => {
  let reads = 0;
  const {store} = await openRun([], {
    lessonsQueue: async (budget, except = []) => {
      if (except.length === 0) return {status: 'available', items: [lessonItem(1, {readings: []})], batchSize: 5};
      reads += 1;
      return reads === 1
        ? {status: 'failed', failure: 'OFFLINE'}
        : {status: 'available', items: [lessonItem(2)], batchSize: 5};
    },
  });
  await until(() => reads === 1, 'first try');
  store.lessonEntry('mountain');
  store.lessonCheck();
  await until(() => kind(store) === 'wkLesson' && session(store).batch[0].subjectId === 2, 'next batch');
  assert.equal(reads, 2);
});
