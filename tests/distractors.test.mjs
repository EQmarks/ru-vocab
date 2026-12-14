import test from 'node:test';
import assert from 'node:assert/strict';
import { buildChoices } from '../public/js/distractors.js';

const words = [
  { id: 'u01-001', ru: 'дом', zh: '房子', pos: '名词', unitId: 'u01' },
  { id: 'u01-002', ru: 'стол', zh: '桌子', pos: '名词', unitId: 'u01' },
  { id: 'u01-003', ru: 'окно', zh: '窗户', pos: '名词', unitId: 'u01' },
  { id: 'u01-004', ru: 'идти', zh: '走', pos: '动词', unitId: 'u01' },
  { id: 'u02-001', ru: 'книга', zh: '书', pos: '名词', unitId: 'u02' },
  { id: 'u02-002', ru: 'читать', zh: '读', pos: '动词', unitId: 'u02' },
];

test('四选一包含正确项且不重复', () => {
  const target = words[0];
  const r = buildChoices(target, words);
  assert.equal(r.options.length, 4);
  assert.ok(r.options[r.correctIndex].id === target.id);
  assert.equal(new Set(r.options.map((w) => w.id)).size, 4);
});

test('同单元同词性优先', () => {
  const target = words[0];
  for (let i = 0; i < 5; i++) {
    const r = buildChoices(target, words);
    const ids = r.options.map((w) => w.id);
    assert.ok(ids.includes('u01-002') && ids.includes('u01-003'));
  }
});

test('候选不足时回退，不崩溃', () => {
  const r = buildChoices(words[0], [words[0], words[1]]);
  assert.equal(r.options.length, 2);
  assert.equal(r.correctIndex >= 0, true);
});

test('同义词和重复释义不会生成相同选项', () => {
  const pool = words.map((word, i) => ({ ...word, zh: i < 2 ? '房子' : ' 窗户 ' }));
  const result = buildChoices(pool[0], pool);
  assert.deepEqual(result.options.map((word) => word.zh.trim()).sort(), ['房子', '窗户']);
});
