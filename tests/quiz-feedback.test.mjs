import test from "node:test";
import assert from "node:assert/strict";
import {createQuiz, createAdvancedQuiz} from "../quiz.js";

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
