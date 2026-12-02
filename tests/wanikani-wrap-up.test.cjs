/**
 * Wrap up: no new subjects start; subjects with a part answered are finished plus up to ten already
 * queued; tapping again restores the queue in order. Pure helpers, then the real store.
 */
const test = require('node:test');
const {assert, loadTypeScript, item, until, openReviews, session} = require('./wanikani-session-harness.cjs');

const {wrapUpOrder, restoreOrder, WRAP_UP_EXTRA_SUBJECTS} = loadTypeScript('src/rn/ui/review/review-session.ts');

const subjectsOf = (order) => [...new Set(order.map((p) => p.index))];
/** Meanings 0..n-1, then readings 0..n-1: every subject has two parts, far apart. */
const twoPart = (n) => [
  ...Array.from({length: n}, (_, index) => ({index, part: 'meaning'})),
  ...Array.from({length: n}, (_, index) => ({index, part: 'reading'})),
];

test('wrap-up keeps the started subjects whole and ten queued ones', () => {
  const order = twoPart(30);
  const trimmed = wrapUpOrder(order, 3); // meanings of 0,1,2 answered; 3 on screen
  assert.equal(WRAP_UP_EXTRA_SUBJECTS, 10);
  // started: 0,1,2; waiting: 3..12 (10 of them, the on-screen one first).
  assert.deepEqual(subjectsOf(trimmed), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.equal(trimmed.length, 26, 'every kept subject keeps both parts');
  const positions = trimmed.map((p) => order.indexOf(p));
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b), 'relative order is untouched');
  assert.deepEqual(trimmed.slice(0, 4), order.slice(0, 4), 'the prompt on screen and behind it stay');
});

test('a short queue and a started-only tail are kept as they are', () => {
  const order = twoPart(4);
  assert.deepEqual(wrapUpOrder(order, 0), order);
  const late = wrapUpOrder(twoPart(20), 20); // every meaning answered, readings left
  assert.equal(late.length, 40, 'nothing new to start, so nothing is dropped');
  const none = wrapUpOrder(twoPart(30), 0, 0);
  assert.deepEqual(subjectsOf(none), [0], 'with no extra allowance only the screen subject stays');
});

test('restoring brings every dropped prompt back after the reader, in order, none twice', () => {
  const full = twoPart(30);
  const trimmed = wrapUpOrder(full, 3);
  // The reader answered up to cursor 8 of the trimmed queue, then taps again.
  const restored = restoreOrder(full, trimmed, 8);
  assert.equal(restored.length, full.length);
  assert.deepEqual(restored.slice(0, 9), trimmed.slice(0, 9));
  const keys = restored.map((p) => `${p.index}:${p.part}`);
  assert.equal(new Set(keys).size, keys.length);
  const tail = restored.slice(9).map((p) => full.indexOf(p));
  assert.deepEqual(tail, [...tail].sort((a, b) => a - b), 'the rest follow the full queue order');
  assert.deepEqual(restoreOrder(full, full, 5), full, 'restoring an untouched queue changes nothing');
});

async function open(count) {
  const items = Array.from({length: count}, (_, i) => item(i + 1, {meanings: [`m${i + 1}`], primaryMeaning: `m${i + 1}`}));
  return openReviews({
    reviewQueue: async () => ({status: 'available', items}),
    submitReview: async () => ({status: 'accepted'}),
  });
}

async function answer(store) {
  const s = session(store);
  store.wkEntry(s.part === 'meaning' ? s.items[s.index].meanings[0] : s.items[s.index].readings[0]);
  store.wkCheck();
  await until(() => session(store).phase === 'correct', 'right answer');
  store.wkContinue();
}

test('the store trims on wrap-up, restores on the second tap, and ends with the summary', async () => {
  const store = await open(30);
  const full = session(store).order;
  assert.equal(session(store).totalParts, 60);
  for (let step = 0; step < 3; step += 1) {
    await answer(store);
    await until(() => session(store).phase === 'answering', 'next prompt');
  }
  store.wkToggleWrapUp();
  const wrapped = session(store);
  assert.equal(wrapped.wrapUp, true);
  assert.equal(wrapped.fullOrder, full);
  assert.equal(wrapped.order.length, wrapped.totalParts);
  assert.ok(wrapped.totalParts < 60);
  assert.equal(wrapped.cursor, 3, 'the reader stays on the same prompt');
  assert.deepEqual(wrapped.order.slice(0, 4), full.slice(0, 4));

  store.wkToggleWrapUp();
  const back = session(store);
  assert.equal(back.wrapUp, false);
  assert.equal(back.fullOrder, null);
  assert.deepEqual(back.order, full, 'tapping again restores the queue in order');
  assert.equal(back.totalParts, 60);
  assert.equal(back.cursor, 3);

  store.wkToggleWrapUp();
  const left = session(store).totalParts - session(store).cursor;
  for (let step = 0; step < left; step += 1) {
    assert.notEqual(store.getState().step.kind, 'wkHome');
    await answer(store);
    if (step < left - 1) await until(() => session(store)?.phase === 'answering' && store.getState().step.kind === 'wkReview', 'next');
  }
  await until(() => store.getState().step.kind !== 'wkReview', 'the session ends');
  assert.equal(store.getState().step.kind, 'wkHome', 'the normal summary: back at the hub');
});

test('wrap-up is not offered while an answer is being sent', async () => {
  let release;
  const sent = new Promise((resolve) => { release = resolve; });
  const store = await openReviews({
    reviewQueue: async () => ({status: 'available', items: [item(1, {readings: [], primaryReading: null})]}),
    submitReview: async () => { await sent; return {status: 'accepted'}; },
  });
  store.wkEntry('mountain');
  store.wkCheck();
  await until(() => session(store).phase === 'correct', 'correct');
  store.wkContinue();
  await until(() => session(store).phase === 'submitting', 'the send');
  const sending = session(store);
  store.wkToggleWrapUp();
  assert.strictEqual(session(store), sending, 'nothing is reshaped under a write');
  release();
});
