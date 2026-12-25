// Only observed wrong selections have an edge. Spelling and legacy text have none.
export function confusions(events, onMiss) {
  const pairs = new Map(), seen = new Set();
  for (const e of events) {
    if (e.isCorrect !== false || !["zh-en", "en-zh", "cloze"].includes(e.skill) ||
        !e.selectedWordId || e.selectedWordId === e.wordId || seen.has(e.id)) continue;
    seen.add(e.id);
    const from = e.wordId, to = e.selectedWordId;
    onMiss?.(from, Date.parse(e.at));
    onMiss?.(to, Date.parse(e.at));
    const key = JSON.stringify([from, to]);
    const p = pairs.get(key) ?? {from, to, count: 0, lastAt: -Infinity};
    p.count++;
    p.repeated = p.count > 1;
    p.lastAt = Math.max(p.lastAt, Date.parse(e.at));
    pairs.set(key, p);
  }
  return [...pairs.values()].sort((a,b) => b.count - a.count || b.lastAt - a.lastAt);
}

export function contrast(pair, words, enrich = word => word) {
  return [pair.from, pair.to].map(id => {
    const word = words.find(w => w.id === id);
    return word ? enrich(word) : null;
  });
}
