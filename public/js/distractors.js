// 四选一释义的干扰项生成：同课/相邻课优先，同词性优先。
// 纯函数，无 DOM；词对象来自 store.words。

function unitOf(word) {
  return word && word.unitId ? String(word.unitId) : '';
}

function posOf(word) {
  return word && word.pos ? String(word.pos) : '';
}

function shuffle(list) {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = out[i];
    out[i] = out[j];
    out[j] = t;
  }
  return out;
}

/**
 * @param {object} word 目标词
 * @param {object[]} words 词库
 * @param {{count?:number, rng?:() => number}} [options]
 * @returns {{options: object[], correctIndex: number}}
 */
export function buildChoices(word, words, options) {
  if (!word) return { options: [], correctIndex: -1 };
  const all = Array.isArray(words) ? words : [];
  const count = Math.min(4, Math.max(2, Math.round((options && options.count) || 4)));
  const unit = unitOf(word);
  const pos = posOf(word);
  const others = all.filter((w) => w && w.id !== word.id && w.zh);
  const unitNumber = (w) => {
    const raw = unitOf(w);
    const match = raw.match(/(\d+)/);
    return match ? Number(match[1]) : NaN;
  };
  const targetUnitNumber = unitNumber(word);
  const adjacent = others.filter((w) => {
    const n = unitNumber(w);
    return Number.isFinite(n) && Number.isFinite(targetUnitNumber) && Math.abs(n - targetUnitNumber) <= 1 && n !== targetUnitNumber;
  });
  const sameUnit = others.filter((w) => unitOf(w) === unit);
  const samePos = others.filter((w) => posOf(w) === pos);
  const sameUnitPos = sameUnit.filter((w) => posOf(w) === pos);
  const adjacentPos = adjacent.filter((w) => posOf(w) === pos);

  const picked = [];
  const seen = new Set([word.id]);
  const meanings = new Set([word.zh.trim()]);
  const take = (list) => {
    if (picked.length >= count - 1) return;
    for (const candidate of shuffle(list)) {
      if (picked.length >= count - 1) return;
      if (!candidate || seen.has(candidate.id) || !candidate.zh) continue;
      const meaning = candidate.zh.trim();
      if (!meaning || meanings.has(meaning)) continue;
      meanings.add(meaning);
      seen.add(candidate.id);
      picked.push(candidate);
    }
  };
  take(sameUnitPos);
  take(adjacentPos);
  take(samePos);
  take(adjacent);
  take(sameUnit);
  take(others);

  const optionList = shuffle([word, ...picked]);
  return { options: optionList, correctIndex: optionList.findIndex((w) => w.id === word.id) };
}

export default buildChoices;
