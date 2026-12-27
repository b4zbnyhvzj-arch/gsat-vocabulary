import {reconcileCatalog} from "../sense-model.js";
import test from "node:test";
import assert from "node:assert/strict";
import {createSpellingQuiz} from "../quiz.js";
import {readEvent, recordAnswer, exportRow, acceptedByService, acceptedWithBlanks} from "../learning-record.js";
import {createSenseFactory} from "../adaptive-quiz.js";
import {makeFixture} from "./sense-fixtures.mjs";

const makeWord = (id, unitId, english, partOfSpeech, chineseMeanings) => ({
  id,
  unitId,
  english,
  partOfSpeech,
  chineseMeanings,
  source: {material: "sample", page: null},
  verificationStatus: "unverified",
});

test("createSpellingQuiz works for small units (<4 words) and skips ambiguous or missing-meaning words", () => {
  const words = [
    makeWord("w1", "u1", "apple", "n.", ["蘋果"]),
    makeWord("w2", "u1", "bike", "n.", ["腳踏車"]),
    makeWord("w3", "u2", "bicycle", "n.", ["腳踏車"]),
    makeWord("w4", "u1", "blank", "n.", [""]),
    makeWord("w5", "u1", "a".repeat(201), "n.", ["超長字"]),
  ];
  const {questions, skipped} = createSpellingQuiz(words, ["u1"], {random: () => 0.1});
  assert.equal(questions.length, 1);
  assert.equal(questions[0].wordId, "w1");
  assert.equal(questions[0].english, "apple");
  assert.deepEqual(questions[0].options, []);
  assert.equal(skipped, 3);
});

test("createSpellingQuiz supports multiple units and limit", () => {
  const words = [
    makeWord("w1", "u1", "apple", "n.", ["蘋果"]),
    makeWord("w2", "u1", "cat", "n.", ["貓"]),
    makeWord("w3", "u2", "desk", "n.", ["書桌"]),
  ];
  const {questions, skipped} = createSpellingQuiz(words, ["u1", "u2"], {limit: 2, random: () => 0.2});
  assert.equal(skipped, 0);
  assert.equal(questions.length, 2);
  assert.equal(new Set(questions.map(q => q.wordId)).size, 2);
});

test("createSpellingQuiz keeps non-colliding secondary senses when first sense collides", () => {
  const words = [
    makeWord("w1", "u1", "address", "n.", ["地址；v. 演講；v. 處理"]),
    makeWord("w2", "u2", "location", "n.", ["地址"]),
  ];
  const {questions, skipped} = createSpellingQuiz(words, ["u1"], {random: () => 0.1});
  assert.equal(skipped, 1);
  assert.equal(questions.length, 2);
  assert.deepEqual(questions.map(q => q.meaning).sort(), ["演講", "處理"]);
});

test("readEvent recovers spelling skill from 15-column legacy rows for permanent spelling modes", () => {
  for (const mode of ["拼字", "多單元 · 拼字"]) {
    const row = ["id-1", "2026-12-27T00:00:00.000Z", 1200, mode, "u1", "w1", "蘋果", "[]", null, "apple", null, "apple", true, false, "w1"];
    const ev = readEvent({row});
    assert.equal(ev?.skill, "spelling");
    assert.equal(ev?.mode, mode);
  }
});

test("createSpellingQuiz disambiguation indexes unmapped chineseMeanings even when word.senses is non-empty (single & mixed)", () => {
  const bike = makeWord("w-bike", "uA", "bike", "n.", ["腳踏車"]);
  const bicycle = {
    ...makeWord("w-bicycle", "uB", "bicycle", "n.", ["自行車", "腳踏車"]),
    senses: [{partOfSpeech: "n.", meaning: "自行車"}],
  };
  const words = [bike, bicycle];
  // Single unit A: bike's 「腳踏車」 collides with bicycle's unmapped chineseMeanings -> 0 questions
  const singleA = createSpellingQuiz(words, ["uA"], {random: () => 0.1});
  assert.equal(singleA.questions.length, 0);
  assert.equal(singleA.skipped, 1);
  // Mixed units A+B: only bicycle's unique 「自行車」 is buildable -> 1 question (consistent with A=0, B=1)
  const mixedAB = createSpellingQuiz(words, ["uA", "uB"], {random: () => 0.1});
  assert.equal(mixedAB.questions.length, 1);
  assert.equal(mixedAB.questions[0].wordId, "w-bicycle");
  assert.equal(mixedAB.questions[0].meaning, "自行車");
});

test("createSpellingQuiz without catalog matches createSenseFactory with catalog on multi-POS fixture", () => {
  const {bank, ctx: {catalog}} = makeFixture();
  const withoutCatalog = createSpellingQuiz(bank.words, ["u"], {quizSettings: bank.quizSettings, random: () => 0.1});
  const factory = createSenseFactory({bank, catalog});
  const withCatalog = [];
  for (const cw of catalog.words) {
    for (const s of cw.senses) {
      const q = factory.build(s.senseId, "spelling", () => 0.1);
      if (q) withCatalog.push(q);
    }
  }
  assert.equal(withoutCatalog.questions.length, withCatalog.length);
  const addrNoCat = withoutCatalog.questions.filter(q => q.wordId === "address").map(q => `${q.partOfSpeech} ${q.meaning}`).sort();
  const addrWithCat = withCatalog.filter(q => q.wordId === "address").map(q => `${q.partOfSpeech} ${q.meaning}`).sort();
  assert.deepEqual(addrNoCat, addrWithCat);
  assert.equal(addrNoCat.length, 3);
});

function assertSpellingParity(bank, units, kinds = new Map()) {
  const preview = createSpellingQuiz(bank.words, units, {quizSettings:bank.quizSettings, kinds});
  const catalog = reconcileCatalog(bank, {sourceKey:"fixture", kinds});
  const factory = createSenseFactory({bank, catalog});
  const actual = catalog.words.filter(w => units.includes(w.unitId))
    .flatMap(w => w.senses.map(s => factory.build(s.senseId, "spelling"))).filter(Boolean);
  const prompts = questions => questions.map(q =>
    [q.unitId, q.wordId, q.english, q.partOfSpeech, q.meaning]).sort();
  assert.deepEqual(prompts(preview.questions), prompts(actual));
  return preview.questions.map(q => [q.english, q.partOfSpeech, q.meaning].join(" ")).sort();
}

test("structured semicolon glosses retain the explicit verb POS in spelling preflight", () => {
  const {bank} = makeFixture();
  const address = bank.words[0];
  address.chineseMeanings[1] = address.senses[1].meaning = "處理；應對";
  const questions = assertSpellingParity(bank, ["u"]);
  assert.deepEqual(questions.filter(q => q.startsWith("address ")),
    ["address n. 地址", "address v. 處理", "address v. 應對", "address v. 向……發表演說"].sort());
});

test("spelling parity across unit scopes, structured, inline and unmapped meanings", () => {
  const noun = (id, meaning) => makeWord(id, "b", id, "n.", [meaning]);
  const {bank:fixture} = makeFixture();
  const cases = [
    [makeWord("address","a","address","n.",["地址；v. 演講；v. 處理"]), noun("location","地址"), noun("speech","演講")],
    [makeWord("bike","a","bike","n.",["腳踏車"]), {...noun("bicycle","自行車"),
      chineseMeanings:["自行車","腳踏車"], senses:[{partOfSpeech:"n.",meaning:"自行車"}]}],
    [{...fixture.words[0],unitId:"a"}, noun("location","處理")],
    [makeWord("address","a","address","n.",["地址（住家；公司）；v.處理;應對"]), noun("location","應對")],
  ];
  for (const words of cases) {
    const bank = {schemaVersion:1, units:["a","b"].map(id => ({id,name:id})), words,
      quizSettings:words[0].senses ? fixture.quizSettings : {wordSettings:{},excludedPairs:[]}};
    for (const scope of [["a"],["b"],["a","b"]]) {
      const prompts = assertSpellingParity(bank, scope);
      if (words === cases[0] && scope.includes("b")) assert.ok(prompts.includes("speech n. 演講"));
    }
  }
});

test("spelling preflight honors the same Sheets phrase classification as the catalog", () => {
  const {bank} = makeFixture();
  const prompts = assertSpellingParity(bank, ["u"], new Map([["address","片語"]]));
  assert.ok(!prompts.some(q => q.startsWith("address ")));
});

test("a Sheets edit awaiting identity resolution blocks the competing spelling across units", () => {
  const car = makeWord("car","a","car","n.",["車子"]);
  const auto = makeWord("auto","b","automobile","n.",["汽車"]);
  const bank = {schemaVersion:1, units:["a","b"].map(id => ({id,name:id})), words:[car,auto],
    quizSettings:{wordSettings:{},excludedPairs:[]}};
  const source = {sourceKey:"sheet", complete:true};
  const prior = reconcileCatalog(bank, source);
  auto.chineseMeanings = ["車子"];
  const catalog = reconcileCatalog(bank, source, prior.map);
  assert.equal(catalog.conflicts[0].reason, "ambiguous-identity");
  assert.deepEqual(catalog.words[1].senses, []);
  const factory = createSenseFactory({bank,catalog});
  const id = catalog.words[0].senses[0].senseId;
  assert.equal(factory.probe(id, "spelling"), false);
  assert.equal(factory.build(id, "spelling"), null);
  assert.deepEqual(createSpellingQuiz(bank.words, ["a","b"]).questions, []);
});

for (const [label, meanings, senses, expected] of [
  ["unmapped multi-POS", ["地址","演講"], undefined, []],
  ["partial multi-POS", ["地址","演講"], [{partOfSpeech:"n.",meaning:"地址"}], []],
  ["explicit verb beside an unmapped row", ["地址","演講"], [{partOfSpeech:"v.",meaning:"演講"}], ["speech n. 演講"]],
  ["inline verb beside an unmapped row", ["地址","v. 演講"], undefined, ["speech n. 演講"]],
  ["unclosed bracket with inline verb", ["地址；v. 演講（公開"], undefined, ["speech n. 演講"]],
  ["unclosed bracket", ["地址（住家"], undefined, ["speech n. 演講"]],
  ["duplicate fingerprints", ["地址","地址。"], undefined, ["speech n. 演講"]],
  ["duplicates beside a valid sense", ["地址","地址。","住址"], undefined, ["address n. 住址","speech n. 演講"]],
]) {
  test("unavailable senses still block ambiguous spellings: " + label, () => {
    const multi = meanings.length > 1 && meanings.some(m => m.includes("演講"));
    const address = makeWord("address","a","address",multi ? "n. & v." : "n.",meanings);
    if (senses) address.senses = senses;
    const words = [address, makeWord("location","b","location","n.",["地址"]),
      makeWord("speech","b","speech","n.",["演講"])];
    const wordSettings = multi ? {address:{sense:{partOfSpeech:"n.",meaning:"地址"}}} : {};
    const bank = {schemaVersion:1, units:["a","b"].map(id => ({id,name:id})), words,
      quizSettings:{wordSettings,excludedPairs:[]}};
    assert.deepEqual(assertSpellingParity(bank, ["a","b"]), expected);
    assert.deepEqual(assertSpellingParity(bank, ["b"]), expected.filter(q => q.startsWith("speech")));
  });
}

test("only answers with option numbers match the sync service's row rule", () => {
  // Mirrors the deployed check: both option numbers must be integers from 1 to 4.
  const service = row => row.length===15 &&
    row.every(x => ["string","number","boolean"].includes(typeof x)) &&
    [8,10].every(i => Number.isInteger(row[i]) && row[i]>=1 && row[i]<=4);
  for (const mode of ["基礎","拼字","多單元 · 拼字","自適應","daily"]) {
    for (const skill of ["zh-en","en-zh","cloze","spelling"]) {
      for (const response of skill==="spelling" ? ["apple","aple"] : [0,3]) {
        const question = {id:"e", wordId:"w", unitId:"u", skill, meaning:"蘋果", english:"apple", attempt:0,
          options:[0,1,2,3].map(i => ({wordId:i ? "x"+i : "w", text:"t"+i, isCorrect:!i}))};
        const row = exportRow(recordAnswer(question, response, {sessionId:"s", mode}));
        assert.equal(acceptedByService(row), service(row), mode+" "+skill);
        assert.equal(acceptedByService(row), skill!=="spelling");
        // The question ID above is not a real one, which the newer service checks.
        assert.equal(acceptedWithBlanks(row), false);
        row[0] = "a".repeat(32);
        assert.equal(acceptedWithBlanks(row), skill==="spelling");
      }
    }
  }
});

test("waiting rows are only offered when the newer service would take each one", () => {
  const row = ["a".repeat(32),"2026-12-26T01:02:03.000Z",900,"拼字","u","w","蘋果","[]",null,"aple",null,"apple",false,false,"w"];
  const unsure = Object.assign([...row], {7:'["a","b","c","d"]', 9:"不確定", 10:2});
  assert.ok(acceptedWithBlanks(row) && acceptedWithBlanks(unsure));
  for (const [i, value] of [[0,"x"],[1,"x"],[2,-1],[2,null],[5,null],[7,'["a"]'],[8,1],[9," "],[9,null],[10,2],[11,null],[12,null],[13,null],[6,"x".repeat(20000)]])
    assert.equal(acceptedWithBlanks(Object.assign([...row], {[i]:value})), false, "spelling " + i);
  for (const [i, value] of [[9,"a"],[10,5],[10,null],[12,true]])
    assert.equal(acceptedWithBlanks(Object.assign([...unsure], {[i]:value})), false, "unsure " + i);
});
