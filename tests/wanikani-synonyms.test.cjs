/**
 * The reader's own meaning synonyms (WaniKani study materials): accepted exactly like an accepted
 * meaning by the rule, loaded for the queue, and addable from the Show-answer area after a miss
 * without undoing the miss. The real review store runs over mocked bridges.
 */
const test = require('node:test');
const {assert, loadTypeScript, item, until, openReviews, session} = require('./wanikani-session-harness.cjs');

const {meaningMatches} = loadTypeScript('src/rn/ui/review/meaning-match.ts');

test('a synonym is accepted exactly like an accepted meaning, with the same normalisation', () => {
  assert.equal(meaningMatches('hill', ['mountain'], ['hill']), true);
  assert.equal(meaningMatches('  Hill. ', ['mountain'], ['hill']), true);
  assert.equal(meaningMatches('hill', ['mountain']), false, 'without it the answer is wrong');
  assert.equal(meaningMatches('hill', ['mountain'], []), false);
});

test('a synonym takes the same near-miss rule: one typo, same opening, long enough', () => {
  assert.equal(meaningMatches('hillock', ['mountain'], ['hillocks']), true);
  assert.equal(meaningMatches('cat', ['mountain'], ['cats']), false, 'under four characters is strict');
  assert.equal(meaningMatches('night', ['mountain'], ['light']), false, 'a different opening is strict');
});

test('synonyms never join the accepted meanings into the pair answer', () => {
  assert.equal(meaningMatches('cool cold', ['Cool', 'Cold'], ['chilly']), true);
  assert.equal(meaningMatches('cool chilly', ['Cool', 'Cold'], ['chilly']), false);
});

const queueWith = (synonyms) => ({
  reviewQueue: async () => ({status: 'available', items: [item(1)]}),
  studyMaterials: async () => ({
    status: 'available', offline: false,
    materials: synonyms == null ? [] : [{subjectId: 1, meaningSynonyms: synonyms}],
  }),
});

test('a synonym typed in a review is judged right and counts nothing against the subject', async () => {
  const store = await openReviews(queueWith(['hill']));
  assert.deepEqual(session(store).synonyms, {1: ['hill']});
  store.wkEntry('hill');
  store.wkCheck();
  await until(() => session(store).phase === 'correct', 'synonym accepted');
  assert.equal(session(store).incorrectMeaning, 0);
});

test('a queue whose synonyms cannot be read still reviews, and the synonym is just a miss', async () => {
  const store = await openReviews({
    reviewQueue: async () => ({status: 'available', items: [item(1)]}),
    studyMaterials: async () => { throw new Error('offline'); },
  });
  assert.deepEqual(session(store).synonyms, {});
  store.wkEntry('hill');
  store.wkCheck();
  await until(() => session(store).phase === 'reviewed', 'miss');
  assert.equal(session(store).incorrectMeaning, 1);
});

test('adding the typed answer after a miss keeps the miss counted, says so, and accepts the retry', async () => {
  const calls = [];
  const store = await openReviews({
    ...queueWith(null),
    addSynonym: async (subjectId, text) => {
      calls.push([subjectId, text]);
      return {status: 'saved', material: {subjectId, meaningSynonyms: ['site synonym', text]}};
    },
  });
  store.wkEntry('hill');
  store.wkCheck();
  await until(() => session(store).phase === 'reviewed', 'miss held');
  assert.equal(session(store).incorrectMeaning, 1);

  store.wkAddSynonym();
  await until(() => session(store).synonymBusy === false && session(store).synonymNote != null, 'synonym saved');
  assert.deepEqual(calls, [[1, 'hill']]);
  // The merged list WaniKani answered with is the one now judged against.
  assert.deepEqual(session(store).synonyms[1], ['site synonym', 'hill']);
  assert.equal(session(store).incorrectMeaning, 1, 'the miss is not undone');
  assert.equal(session(store).wrong[0].meaning, 1);
  assert.equal(session(store).phase, 'reviewed');
  assert.match(session(store).synonymNote.text, /still counts as a miss/);
  assert.equal(session(store).synonymNote.tone, 'info');

  // The retry is now right, and still reports one wrong meaning.
  store.wkContinue();
  store.wkEntry('hill');
  store.wkCheck();
  await until(() => session(store).phase === 'correct', 'retry accepted');
  assert.equal(session(store).incorrectMeaning, 1);
});

test('the add is offered only for a held wrong meaning, and a second tap while it is in flight is ignored', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let calls = 0;
  const store = await openReviews({
    ...queueWith(null),
    addSynonym: async (subjectId, text) => {
      calls += 1;
      await gate;
      return {status: 'saved', material: {subjectId, meaningSynonyms: [text]}};
    },
  });
  store.wkAddSynonym(); // nothing is held yet
  assert.equal(calls, 0);
  store.wkEntry('hill');
  store.wkCheck();
  await until(() => session(store).phase === 'reviewed', 'miss held');
  store.wkAddSynonym();
  store.wkAddSynonym();
  assert.equal(session(store).synonymBusy, true);
  release();
  await until(() => session(store).synonymBusy === false, 'done');
  assert.equal(calls, 1);
});

test('a token without the study_materials permission is told so, and nothing is added', async () => {
  const store = await openReviews({...queueWith(null), addSynonym: async () => ({status: 'refused'})});
  store.wkEntry('hill');
  store.wkCheck();
  await until(() => session(store).phase === 'reviewed', 'miss held');
  store.wkAddSynonym();
  await until(() => session(store).synonymNote != null, 'refusal');
  assert.equal(session(store).synonymNote.tone, 'error');
  assert.match(session(store).synonymNote.text, /study_materials/);
  assert.deepEqual(session(store).synonyms, {});
  assert.equal(session(store).incorrectMeaning, 1);
});

test('a network failure leaves the list and the miss alone', async () => {
  const store = await openReviews({...queueWith(['hill']), addSynonym: async () => ({status: 'failed', failure: 'OFFLINE'})});
  store.wkEntry('valley');
  store.wkCheck();
  await until(() => session(store).phase === 'reviewed', 'miss held');
  store.wkAddSynonym();
  await until(() => session(store).synonymNote != null, 'failure');
  assert.equal(session(store).synonymNote.tone, 'error');
  assert.deepEqual(session(store).synonyms[1], ['hill']);
});

test('removing a synonym takes the merged list WaniKani answers with', async () => {
  const store = await openReviews({
    ...queueWith(['hill', 'knoll']),
    removeSynonym: async (subjectId, text) => ({status: 'saved', material: {subjectId, meaningSynonyms: ['knoll']}}),
  });
  store.wkRemoveSynonym('hill');
  await until(() => session(store).synonymNote != null, 'removed');
  assert.deepEqual(session(store).synonyms[1], ['knoll']);
  assert.equal(session(store).synonymNote.text, 'Removed “hill”.');
  store.wkEntry('hill');
  store.wkCheck();
  await until(() => session(store).phase === 'reviewed', 'now a miss');
});
