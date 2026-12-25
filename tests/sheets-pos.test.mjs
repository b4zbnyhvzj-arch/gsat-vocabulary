import test from "node:test";
import assert from "node:assert/strict";
import {prepareSheets} from "../sheets.js";

const empty = {schemaVersion:1, units:[], words:[], quizSettings:{wordSettings:{}, excludedPairs:[]}};
const rows = (forms, kind="單字") => [
  [["B","U",1]], [["s","B","U","quickly","迅速地",forms,kind]], [],
];

test("Sheets recognizes adverbs and keeps the first label for mixed entries", () => {
  for (const [forms, expected] of [
    ["adv.","adv."], [" ADV ","adv."], ["副詞","adv."], ["adv.（時間）","adv."],
    ["adj./adv.","adj."], ["prep./adv.","prep."], ["adventure","未標示"],
  ]) {
    assert.equal(prepareSheets(empty, rows(forms)).bank.words[0].partOfSpeech, expected, forms);
  }
  assert.equal(prepareSheets(empty, rows("副詞片語","片語")).bank.words[0].partOfSpeech, "phr.");
  const legacy = rows("");
  legacy[1][0][9] = "old";
  legacy[2].push(["quickly","adv.","old"]);
  assert.equal(prepareSheets(empty, legacy).bank.words[0].partOfSpeech, "adv.");
});

test("resync repairs a previous unmarked import without overwriting local edits", () => {
  const data = rows("adv.");
  const {bank} = prepareSheets(empty, data);
  const word = bank.words[0];
  word.partOfSpeech = "未標示";
  const baseline = new Map([[word.id, JSON.stringify(word)]]);
  const result = prepareSheets(bank, data, baseline);
  assert.deepEqual(result.bank.words, [{...word, partOfSpeech:"adv."}]);
  assert.equal(result.imported.get(word.id), JSON.stringify(result.bank.words[0]));
  word.partOfSpeech = "adj.";
  assert.deepEqual(prepareSheets(bank, data, baseline).bank, bank);
});
