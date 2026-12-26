/**
 * WaniKani's side of study activity: the account's study per day, drawn as a twelve-week series where
 * an older day with nothing on it is unknown (never zero), and the Home streak that counts a day when
 * Anki or WaniKani has activity.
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
  const run = new vm.Script(`(function (require, module, exports) { ${javascript}\n})`, {
    filename: relativePath,
  }).runInThisContext();
  run(mockedRequire, module, module.exports);
  return module.exports;
}

const model = loadTypeScript('src/rn/ui/analytics/model.ts');
const streak = loadTypeScript('src/rn/ui/home/streak.ts', (name) => {
  if (name === '../analytics/model') return model;
  throw new Error(`Unexpected import: ${name}`);
});

// Wednesday 2 Dec 2026, noon local time.
const now = new Date(2026, 11, 2, 12).getTime();
const key = (daysAgo) => model.localDateKey(new Date(2026, 11, 2 - daysAgo));
const studied = (perDay, knownFrom = perDay[0]?.date ?? null) => ({perDay, knownFrom});

test('a day with study on it always counts; an empty one is zero only once the activity is known', () => {
  // Study seen thirty days ago, before the activity was kept (ten days ago), and since.
  const answer = studied(
    [{date: key(30), count: 3}, {date: key(4), count: 12}, {date: key(0), count: 7}], key(10)
  );
  const activity = model.waniKaniDays(answer, now, 84);
  assert.equal(activity.length, 84);
  const at = (daysAgo) => activity.find((day) => day.daysAgo === daysAgo).cards;
  assert.equal(at(0), 7);
  assert.equal(at(4), 12);
  assert.equal(at(2), 0);
  assert.equal(at(10), 0);
  assert.equal(at(11), null, 'before the activity was kept an empty day is unknown');
  assert.equal(at(30), 3, 'but a day with study on it is known');
});

test('no activity at all knows no day', () => {
  for (const empty of [null, studied([])]) {
    assert.ok(model.waniKaniDays(empty, now, 84).every((day) => day.cards == null));
  }
});

test('the grid labels itself in subjects and keeps unknown cells apart from zeros', () => {
  const answer = studied([{date: key(6), count: 2}, {date: key(0), count: 5}]);
  const grid = model.heatmap(model.waniKaniDays(answer, now, 84), now, 'subjects');
  assert.equal(grid.unit, 'subjects');
  assert.equal(grid.partial, true, 'days before the first entry are unknown');
  assert.equal(grid.cards, 7);
  assert.equal(grid.activeDays, 2);
  const cells = grid.columns.flat().filter(Boolean);
  const today = cells.find((cell) => cell.daysAgo === 0);
  assert.equal(today.unit, 'subjects');
  assert.match(today.spoken, /5 subjects$/);
  const zero = cells.find((cell) => cell.daysAgo === 3);
  assert.equal(zero.level, 0);
  assert.match(zero.spoken, /No subjects$/);
  const unknown = cells.find((cell) => cell.daysAgo === 30);
  assert.equal(unknown.level, null);
  assert.match(unknown.spoken, /Activity unknown$/);
  // Anki's grid is unchanged: it still counts cards.
  assert.equal(model.heatmap([{daysAgo: 0, cards: 4}], now).columns.flat().find(Boolean).unit, 'cards');
});

// ----------------------------------------------------------------------------------------- streak

const days = (...counts) => counts; // today first

test('without WaniKani activity the streak is exactly the Anki-only one', () => {
  const week = streak.makeStreak(days(2, 3, 0, 1, 1, 1, 1), null, now);
  assert.equal(week.status, 'ready');
  assert.equal(week.days, 2);
  assert.equal(week.includesWaniKani, false);
  // A null Anki day still makes the week unavailable, as before.
  assert.equal(streak.makeStreak(days(2, null, 1, 1, 1, 1, 1), null, now).status, 'unavailable');
});

test('a day Anki missed counts when WaniKani has study on it', () => {
  const answer = studied([{date: key(6), count: 1}, {date: key(1), count: 9}]);
  const anki = days(4, 0, 2, 2, 2, 2, 2);
  assert.equal(streak.makeStreak(anki, null, now).days, 1);
  const week = streak.makeStreak(anki, answer, now);
  assert.equal(week.days, 7, 'yesterday is bridged by WaniKani');
  assert.equal(week.includesWaniKani, true);
  assert.equal(week.weekdays.find((d) => d.daysAgo === 1).active, true);
});

test('an Anki zero stands when WaniKani is silent or does not reach back that far', () => {
  // WaniKani is known from today, so yesterday is unknown to it and Anki's zero stands.
  const answer = studied([{date: key(0), count: 3}]);
  const week = streak.makeStreak(days(0, 0, 5, 5, 5, 5, 5), answer, now);
  assert.equal(week.days, 1);
  assert.equal(week.weekdays.find((d) => d.daysAgo === 1).active, false);
});

test('WaniKani alone can fill a day Anki could not answer, but a WaniKani zero cannot', () => {
  assert.equal(streak.combineDay(null, 6), 6);
  assert.equal(streak.combineDay(null, 0), null);
  assert.equal(streak.combineDay(null, null), null);
  assert.equal(streak.combineDay(0, 0), 0);
  assert.equal(streak.combineDay(0, null), 0);
  assert.equal(streak.combineDay(3, 4), 7);
  const answer = studied([{date: key(2), count: 1}, {date: key(0), count: 1}]);
  const filled = streak.makeStreak(days(null, 5, null, 5, 5, 5, 5), answer, now);
  assert.equal(filled.status, 'ready', 'both Anki-less days are carried by WaniKani');
  assert.equal(filled.days, 7);
  // Only one of them is: the other stays unknown, so the week is still not answerable.
  const half = streak.makeStreak(days(null, 5, null, 5, 5, 5, 5), studied([{date: key(2), count: 1}]), now);
  assert.equal(half.status, 'unavailable');
});

test('a streak WaniKani carries today counts as running', () => {
  const answer = studied([{date: key(0), count: 2}]);
  const week = streak.makeStreak(days(0, 3, 3, 0, 1, 1, 1), answer, now);
  assert.equal(week.days, 3);
  assert.equal(week.completedToday, 2);
});

test('Anki missing with WaniKani activity yields a WaniKani-only streak > 0', () => {
  const answer = studied([
    {date: key(2), count: 4},
    {date: key(1), count: 2},
    {date: key(0), count: 3},
  ]);
  const week = streak.resolveHomeStreak({
    ankiUnavailable: true,
    daily: null,
    dailyError: 'ANKI_NOT_INSTALLED',
    waniKaniConnected: true,
    waniKaniLoading: false,
    waniKaniActivity: answer,
    now,
  });
  assert.equal(week.status, 'ready');
  assert.equal(week.days, 3);
  assert.equal(week.completedToday, 3);
  assert.equal(week.includesAnki, false);
  assert.equal(week.includesWaniKani, true);
  assert.equal(week.weekdays.find((d) => d.daysAgo === 0).active, true);
  assert.equal(week.weekdays.find((d) => d.daysAgo === 1).active, true);
  assert.match(streak.streakBannerLabel(week), /when WaniKani shows activity/);
  assert.doesNotMatch(streak.streakBannerLabel(week), /Anki study days/);
  assert.equal(streak.streakWeekdaySourcePrefix(week), 'WaniKani ');

  // Connected with empty WaniKani activity is still ready at 0 days (not unavailable).
  const emptyWeek = streak.resolveHomeStreak({
    ankiUnavailable: true,
    daily: null,
    dailyError: null,
    waniKaniConnected: true,
    waniKaniLoading: false,
    waniKaniActivity: studied([]),
    now,
  });
  assert.equal(emptyWeek.status, 'ready');
  assert.equal(emptyWeek.days, 0);
  assert.equal(emptyWeek.includesAnki, false);
  assert.equal(emptyWeek.includesWaniKani, true);
});

test('both Anki and WaniKani missing yields unavailable', () => {
  const week = streak.resolveHomeStreak({
    ankiUnavailable: true,
    daily: null,
    dailyError: 'AnkiDroid not installed',
    waniKaniConnected: false,
    waniKaniLoading: false,
    waniKaniActivity: null,
    now,
  });
  assert.equal(week.status, 'unavailable');
  assert.equal(week.days, null);
  assert.equal(week.includesAnki, false);
  assert.equal(week.includesWaniKani, false);
  assert.match(streak.streakBannerLabel(week), /Connect Anki or WaniKani/);
});

test('both Anki and WaniKani present unions study days and names both sources', () => {
  const answer = studied([{date: key(3), count: 1}, {date: key(1), count: 5}]);
  const week = streak.resolveHomeStreak({
    ankiUnavailable: false,
    daily: days(2, 0, 3, 0, 1, 1, 1),
    dailyError: null,
    waniKaniConnected: true,
    waniKaniLoading: false,
    waniKaniActivity: answer,
    now,
  });
  assert.equal(week.status, 'ready');
  assert.equal(week.days, 7);
  assert.equal(week.includesAnki, true);
  assert.equal(week.includesWaniKani, true);
  assert.match(streak.streakBannerLabel(week), /Anki or WaniKani shows activity/);
  assert.equal(streak.streakWeekdaySourcePrefix(week), '');
});

test('Anki-only present ignores a disconnected WaniKani and names only Anki', () => {
  const week = streak.resolveHomeStreak({
    ankiUnavailable: false,
    daily: days(1, 2, 0, 0, 0, 0, 0),
    dailyError: null,
    waniKaniConnected: false,
    waniKaniLoading: false,
    waniKaniActivity: studied([{date: key(2), count: 9}]),
    now,
  });
  assert.equal(week.status, 'ready');
  assert.equal(week.days, 2);
  assert.equal(week.includesAnki, true);
  assert.equal(week.includesWaniKani, false);
  assert.match(streak.streakBannerLabel(week), /Anki study days/);
  assert.equal(streak.streakWeekdaySourcePrefix(week), 'Anki ');
});
