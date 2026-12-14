import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceLearning, applyReview, newCard, DAY_MS, statusOf, isDue } from '../public/js/srs.js';
import { createStore } from '../public/js/store.js';

const T0 = new Date('2026-12-07T10:00:00+08:00').getTime();
const WORDS = { version: 1, units: [{ id: 'u01', title: '第1课', words: [
  { id: 'u01-001', ru: 'дом', stress: 'дом', tr: 'dom', zh: '房子', pos: '名词', level: 1 },
  { id: 'u01-002', ru: 'стол', stress: 'сто́л', tr: 'stol', zh: '桌子', pos: '名词', level: 2 },
  { id: 'u01-003', ru: 'окно', stress: 'окно́', tr: 'okno', zh: '窗户', pos: '名词', level: 2 },
]}]};

function memStorage() {
  const m = new Map();
  return { getItem: (k) => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

test('四阶段连续答对 4 次完成，首复 2 天', () => {
  let c = newCard(T0);
  for (let i = 1; i <= 3; i++) {
    c = advanceLearning(c, true, T0 + i);
    assert.equal(c.phase, 'learning');
    assert.equal(c.streak, i);
  }
  c = advanceLearning(c, true, T0 + 4);
  assert.equal(c.phase, 'review');
  assert.equal(c.stage, 4);
  assert.equal(c.interval, 2);
  assert.equal(c.ease, 2.5);
  assert.equal(c.due, T0 + 4 + 2 * DAY_MS);
  assert.equal(isDue(c, T0 + 4 + 2 * DAY_MS), true);
});

test('答错清零并从阶段 1 重来，学习完成后首复 1 天', () => {
  let c = advanceLearning(newCard(T0), true, T0 + 1);
  c = advanceLearning(c, true, T0 + 2);
  c = advanceLearning(c, false, T0 + 3);
  assert.equal(c.phase, 'learning');
  assert.equal(c.stage, 0);
  assert.equal(c.streak, 0);
  assert.equal(c.learnErrors, 1);
  for (let i = 0; i < 4; i++) c = advanceLearning(c, true, T0 + 10 + i);
  assert.equal(c.phase, 'review');
  assert.equal(c.interval, 1);
  assert.equal(c.ease, 2.3);
});

test('兼容旧调用显式指定的三阶段学习', () => {
  let c = newCard(T0);
  for (let i = 0; i < 3; i++) c = advanceLearning(c, true, T0 + i, { stageCount: 3 });
  assert.equal(c.phase, 'review');
  assert.equal(c.stage, 3);
  assert.equal(c.interval, 2);
});

test('关闭拼写仍需完成第四段回想俄语', async () => {
  const store = createStore({ storage: memStorage(), now: () => T0 });
  await store.init({ words: WORDS, fetchImpl: null });
  store.setSettings({ spellLearn: false });
  for (let i = 0; i < 3; i++) store.learnCard('u01-001', true, T0 + i);
  assert.equal(store.cardOf('u01-001').phase, 'learning');
  assert.equal(store.todayStat(T0).new, 0);
  assert.equal(store.learnCard('u01-001', true, T0 + 3).phase, 'review');
  assert.equal(store.todayStat(T0).new, 1);
});

test('复习认识延长间隔，模糊/忘记回学习', () => {
  let c = { ...newCard(T0), phase: 'review', reps: 1, interval: 2, ease: 2.5, due: T0 };
  const known = applyReview(c, 2, T0);
  assert.equal(known.phase, 'review');
  assert.equal(known.interval, 5);
  assert.equal(known.ease, 2.6);

  const fuzzy = applyReview(c, 1, T0);
  assert.equal(fuzzy.phase, 'learning');
  assert.equal(fuzzy.stage, 0);
  assert.equal(fuzzy.ease, 2.35);

  const forgot = applyReview(c, 0, T0);
  assert.equal(forgot.phase, 'learning');
  assert.equal(forgot.lapses, 1);
  assert.equal(forgot.ease, 2.2);
});

test('store 学习/复习入口与旧卡迁移', async () => {
  const storage = memStorage();
  storage.setItem('rv.state.v1', JSON.stringify({
    schema: 1,
    updatedAt: T0,
    cards: { 'u01-001': { ease: 2.5, interval: 3, due: T0, reps: 2, lapses: 0, correct: 2, wrong: 0, last: T0, updatedAt: T0 } },
    customWords: [], settings: {}, stats: { days: {} }, meta: {},
  }));
  const store = createStore({ storage, now: () => T0 });
  await store.init({ words: WORDS, fetchImpl: null });
  const old = store.cardOf('u01-001');
  assert.equal(old.phase, 'review');
  assert.equal(old.stage, 4);
  assert.equal(statusOf(old), 'review');

  for (let i = 0; i < 4; i++) store.learnCard('u01-002', true, T0 + i, { stageCount: 4 });
  const learned = store.cardOf('u01-002');
  assert.equal(learned.phase, 'review');
  const reviewed = store.reviewCard('u01-002', 2, T0 + 10);
  assert.equal(reviewed.interval, 5);
  assert.equal(store.todayStat(T0).review, 1);
});

test('改判忘记替换原评分，并从复习入口续练', async () => {
  const storage = memStorage();
  const store = createStore({ storage, now: () => T0 });
  await store.init({ words: WORDS, fetchImpl: null });
  const id = 'u01-001';
  for (let i = 0; i < 3; i++) store.learnCard(id, true, T0 + i, { stageCount: 3 });

  const previous = store.cardOf(id);
  const reviewTime = previous.due;
  const graded = store.reviewCard(id, 2, reviewTime);
  const fixed = store.fixReviewCard(id, previous, graded, reviewTime + DAY_MS);
  const expected = applyReview(previous, 0, reviewTime);
  assert.deepEqual(fixed, { ...expected, updatedAt: reviewTime + DAY_MS });
  assert.deepEqual(store.todayStat(reviewTime), { new: 0, review: 1, correct: 0, wrong: 1 });
  assert.equal(store.todayStat(reviewTime + DAY_MS).wrong, 0);
  assert.throws(() => store.fixReviewCard(id, previous, graded, reviewTime + DAY_MS));

  store.setSettings({ reviewPerDay: 1 }, reviewTime + DAY_MS + 1);
  store.learnCard(id, true, reviewTime + DAY_MS + 2, { stageCount: 3 });
  const restored = createStore({ storage, now: () => reviewTime + DAY_MS + 3 });
  storage.setItem('rv.state.v1', JSON.stringify(store.exportPayload()));
  await restored.init({ words: WORDS, fetchImpl: null });
  assert.equal(restored.cardOf(id).stage, 1);
  assert.deepEqual(restored.buildSession('review', reviewTime + DAY_MS + 3).items, [{ id, kind: 'review' }]);
  restored.setSettings({ reviewPerDay: 0 }, reviewTime + DAY_MS + 4);
  assert.deepEqual(restored.buildSession('review', reviewTime + DAY_MS + 4).items, [{ id, kind: 'review' }]);
});
