export const ADAPTIVE_CONFIG = Object.freeze({
  version: 1,
  weights: Object.freeze([40, 35, 20, 5]),
  skills: Object.freeze([
    ["zh-en"], ["zh-en", "context-sense"], ["spelling", "context-sense"], ["context-sense"]
  ].map(Object.freeze)),
  recentDays: 7, errorBoost: 2, ageDays: 14, importanceGain: 0.5, gap: 2, options: 4
});
