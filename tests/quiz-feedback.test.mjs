import test from "node:test";
import assert from "node:assert/strict";
import {createQuiz, createAdvancedQuiz, optionNote} from "../quiz.js";

const words = ["book", "pen", "bag", "desk"].map((english, i) => ({
  english, id: english, unitId: "unit", partOfSpeech: "n.",
  chineseMeanings: [["書", "冊"], ["筆"], ["袋子"], ["書桌"]][i],
}));
const random = () => 0.25;

test("wrong-answer translations follow shuffled choices in both directions and review", () => {
  for (const reverse of [false, true]) {
    for (const wordIds of [undefined, ["book"]]) {
      for (const question of createQuiz(words, "unit", {reverse, wordIds, random})) {
        for (const option of question.options) {
          const word = words.find(w => w.id === option.wordId);
          assert.equal(option.translation, reverse ? word.english : word.chineseMeanings.join("；"));
        }
      }
    }
  }
});

test("advanced choices use the source word even for inflections", () => {
  const examples = {schemaVersion: 1, questions: [{
    id: "example", unitId: "unit", sentence: "Two {{blank}}.", wordId: "book",
    distractorIds: ["pen", "bag", "desk"], choices: ["books", "pens", "bags", "desks"],
  }]};
  const [question] = createAdvancedQuiz(words, "unit", {examples, random});
  assert.deepEqual(Object.fromEntries(question.options.map(o => [o.text, o.translation])),
    {books: "書；冊", pens: "筆", bags: "袋子", desks: "書桌"});
});

test("each kind of option names its meaning with the part of speech", () => {
  const word = (chineseMeanings, partOfSpeech = "n.", senses) => ({english: "x", partOfSpeech, chineseMeanings, senses});
  const plain = w => optionNote({translation: w.chineseMeanings.join("；")}, w, null, false);
  assert.equal(plain(word(["書", "冊"])), "n. 書；冊");
  assert.equal(plain(word(["權利、正確的；adj. 右邊的", "右派"])), "n. 權利、正確的；adj. 右邊的；n. 右派");
  assert.equal(plain(word(["v. 密謀；n. 方案"])), "v. 密謀；n. 方案");
  assert.equal(plain(word(["地址", "處理", "演說"], "n. & v.", [["n.", "地址"], ["v.", "處理"], ["v.", "演說"]]
    .map(([partOfSpeech, meaning]) => ({partOfSpeech, meaning})))), "n. 地址；v. 處理；演說");
  assert.equal(plain(word(["某義"], "未標示")), "某義");
  // A sense question offers one sense, and only that one is named.
  const catalogWord = {senses: [{senseId: "a", pos: "v.", meaningZh: "利用"}, {senseId: "b", pos: "n.", meaningZh: "壯舉"}]};
  assert.equal(optionNote({senseId: "b"}, word(["利用", "壯舉"]), catalogWord, false), "n. 壯舉");
  assert.equal(optionNote({senseId: "gone"}, word(["利用"], "v."), catalogWord, false), "v. 利用");
  assert.equal(optionNote({senseId: "b"}, word(["利用"], "v."), null, false), "v. 利用");
  // Changed or removed since the question was made.
  assert.equal(optionNote({translation: "舊義"}, word(["新義"]), null, false), "舊義");
  assert.equal(optionNote({translation: "舊義"}, undefined, null, false), "舊義");
  assert.equal(optionNote({senseId: "b"}, undefined, null, false), null);
  assert.equal(optionNote({senseId: "b"}, word(["利用"]), catalogWord, true), "x");
});
