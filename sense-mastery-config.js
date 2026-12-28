// Version is part of the replay cache key. Nothing here is stored with the answers.
export const SENSE_MASTERY_CONFIG = Object.freeze({
  version: 4,
  up: Object.freeze([2, 3, 3]),
  down: Object.freeze([0, 2, 2, 1]),
  stageDays: 2,
  context: 1,
  spelling: 1,
  offsetHours: 8,
  // Right on this many different days is mastered as well, whatever the rules above say.
  days: 3
});
