import test from "node:test";
import assert from "node:assert/strict";
import {createLearningData} from "../learning-data.js";

globalThis.document = {querySelector: () => ({})};
const {session, examplesFor} = await import("../study.js");
const {readEnglish, stopSpeech} = await import("../pronunciation.js");
delete globalThis.document;

const words = ["a","b","c"].map(id => ({id}));
test("resume by ID, reconcile additions and removals without duplicates", () => {
  const {cards} = session(words, "shuffle", () => 0);
  assert.deepEqual(cards.map(w => w.id), ["b","c","a"]);
  const saved = {random:true, order:["b","c","a","a"], id:"a"};
  assert.deepEqual(session(words,saved), {cards,index:2});
  assert.deepEqual(session([words[1],words[0],{id:"d"}],saved),
    {cards:[words[1],words[0],{id:"d"}],index:1});
  assert.equal(session(words,{id:"gone"}).index,0);
  assert.deepEqual(session(words,null).cards,words);
});

test("Sheets alias, incremental examples, inflected cloze and missing content", () => {
  const aliases = new Map([["a","sheet"]]);
  const examples = {one:{sentence:"We run.",translation:"我們跑步。"}};
  const data = {schemaVersion:1,entries:{sheet:{examples}}};
  const read = () => examplesFor(words[0],aliases,data,[]);
  assert.deepEqual(read(),[examples.one]);
  examples.two = {sentence:"Run!",senseId:"2"};
  assert.deepEqual(read(),[examples.one,examples.two]);
  assert.deepEqual(examplesFor(words[1],aliases,data,[]),[]);
  assert.equal(examplesFor(words[0],aliases,null,[{wordId:"sheet",sentence:"He {{blank}}.",choices:["runs"]}])[0].sentence,"He runs.");
});

test("unit cursors survive reopen and respect restore revision without changing prior data", async () => {
  const map = new Map([["gsat-vocabulary:v1","history"],["gsat-vocabulary:bank:v1","bank"]]);
  const open = () => createLearningData({getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)},
    {request:(_,fn)=>Promise.resolve().then(fn)});
  await open().saveCursor(null,"u",{id:"a"});
  assert.deepEqual(await open().readCursor("u"),{id:"a"});
  assert.equal(await open().readCursor("v"),null);
  await assert.rejects(open().saveCursor("old","u",{id:"b"}));
  assert.deepEqual([...map.values()],["history","bank",'{"id":"a"}']);
});

test("slow repeat, rapid cancellation, stale callbacks, unsupported speech", async t => {
  const events = [], messages = [];
  globalThis.SpeechSynthesisUtterance = class {constructor(text){this.text=text}};
  globalThis.speechSynthesis = {getVoices:()=>[],speak:u=>events.push(u),cancel:()=>events.push("cancel")};
  t.after(()=>{delete globalThis.SpeechSynthesisUtterance;delete globalThis.speechSynthesis});
  const say = slow => readEnglish("run",slow,m=>messages.push(m));
  const first = say(true), second = say(false);
  assert.deepEqual(events.map(v=>v.rate??v),[0.72,"cancel",1]);
  events[0].onerror();
  events[2].onend();
  await Promise.all([first,second]);
  assert.deepEqual(messages,["",""]);
  delete globalThis.speechSynthesis;
  await say(false);
  assert.match(messages.at(-1),/無法朗讀/);
  stopSpeech();
});

test("highlightTargetSegments highlights base word and inflections safely", async () => {
  globalThis.document = {querySelector: () => ({})};
  const {highlightTargetSegments} = await import("../study.js");
  delete globalThis.document;
  const segments = highlightTargetSegments(
    "Analysts speculated and are speculating on the shift.",
    "speculate",
    {base: "speculate", past: "speculated", pastParticiple: "speculated"},
  );
  assert.deepEqual(segments.filter(s => s.highlight).map(s => s.text), ["speculated", "speculating"]);
  assert.equal(segments.map(s => s.text).join(""), "Analysts speculated and are speculating on the shift.");
});

test("extensionsFor merges study-content.json and word.learning and auto-hides when empty", async () => {
  globalThis.document = {querySelector: () => ({})};
  const {extensionsFor, examplesFor, sanitizeStatuses, summarizeStatuses} = await import("../study.js");
  delete globalThis.document;

  const aliases = new Map([["w1", "S1"]]);
  const content = {
    schemaVersion: 1,
    entries: {
      S1: {
        ipa: "/ˈspek.jə.leɪt/",
        wordFamily: [{word: "speculation", partOfSpeech: "n.", meaning: "推測"}],
        phrases: [{phrase: "speculate about", meaning: "推測……"}],
        synonyms: ["guess"],
        antonyms: ["verify"],
        confusables: [{word: "spectacle", meaning: "奇觀"}],
        hints: ["spec (看) + ulate"],
      },
    },
  };
  const word = {
    id: "w1",
    english: "speculate",
    learning: {
      examples: [{en: "We speculated about the outcome.", zh: "我們推測了結果。"}],
      englishDefinition: "to form a theory without firm evidence",
    },
  };
  const ext = extensionsFor(word, aliases, content);
  assert.equal(ext.hasExtensions, true);
  assert.equal(ext.ipa, "/ˈspek.jə.leɪt/");
  assert.equal(ext.englishDefinition, "to form a theory without firm evidence");
  assert.equal(ext.derivatives[0].word, "speculation");
  assert.equal(ext.collocations[0].phrase, "speculate about");
  assert.equal(ext.synonyms[0].word, "guess");
  assert.equal(ext.antonyms[0].word, "verify");
  assert.equal(ext.confusables[0].word, "spectacle");
  assert.equal(ext.memoryTip, "spec (看) + ulate");

  const exs = examplesFor(word, aliases, content, []);
  assert.equal(exs.length, 1);
  assert.equal(exs[0].sentence, "We speculated about the outcome.");

  assert.equal(extensionsFor({id: "w2", english: "plain"}, aliases, content).hasExtensions, false);

  const statuses = sanitizeStatuses({w1: "familiar", w2: "unfamiliar", bad: "invalid"});
  assert.deepEqual(statuses, {w1: "familiar", w2: "unfamiliar"});
  assert.deepEqual(summarizeStatuses([word, {id: "w2"}], statuses), {familiar: 1, unfamiliar: 1, total: 2});
});

test("bank.js validates and preserves optional word.learning across merge, backup, and Sheets sync", async () => {
  const {BANK_SCHEMA_VERSION, validateBank, mergeBanks} = await import("../bank.js");
  const {makeLearningBackup, parseLearningBackup} = await import("../learning-data.js");
  const {prepareSheets} = await import("../sheets.js");

  const unitId = "gsheet-" + encodeURIComponent("Book1 U1");
  const priorWord = {
    id: "S1",
    unitId,
    english: "apple",
    chineseMeanings: ["蘋果"],
    partOfSpeech: "n.",
    source: {material: "Sheets S1", page: "n."},
    verificationStatus: "unverified",
    learning: {
      examples: [{en: "She ate an apple.", zh: "她吃了一顆蘋果。"}],
      memoryTip: "基本名詞",
    },
  };
  const bank = {
    schemaVersion: BANK_SCHEMA_VERSION,
    units: [{id: unitId, name: "Book1 U1", textbook: "Book1"}],
    words: [priorWord],
    quizSettings: {wordSettings: {}, excludedPairs: []},
  };
  assert.doesNotThrow(() => validateBank(bank));
  assert.throws(() => validateBank({...bank, words: [{...priorWord, learning: {badField: 1}}]}), /延伸學習資料無效/);

  const merged = mergeBanks(bank, {...bank, words: [{...priorWord, learning: undefined}]});
  assert.equal(merged.words[0].learning.memoryTip, "基本名詞");

  const parsed = parseLearningBackup(JSON.stringify(makeLearningBackup(merged, {mistakes: [], quizResults: []})));
  assert.equal(parsed.bank.words[0].learning.examples[0].en, "She ate an apple.");

  const {bank: synced} = prepareSheets(bank, [
    [["Book1", "U1", "1"]],
    [["S1", "Book1", "U1", "apple", "蘋果（新）", "n.", "單字", "", "", ""]],
    [],
  ], new Map([["S1", JSON.stringify(priorWord)]]));
  assert.equal(synced.words[0].learning.examples[0].en, "She ate an apple.");
});


test("DEV Sheet columns L–O and Q–R follow local IDs and refresh independently of quiz data", async () => {
  const {studyCard, prepareSheets, parseSheetRanges, completeStudyColumns} = await import("../sheets.js");
  const {extensionsFor} = await import("../study.js");
  const {BANK_SCHEMA_VERSION} = await import("../bank.js");
  const header = ["單字 ID", ...Array(8), "舊紀錄 ID", "來源備註", "英文例句", "常用搭配詞", "同義字", "反義字"];
  const row = ["S", "B", "U", "test", "測試", "n.", "單字", "", "", "", "note",
    "A; B.", "one; two； three\nfour", "exam; Exam", "無合適常用詞"];
  const data = [[["教材類別"], ["B","U","1"]], [header,row], [[...Array(11),"題目 ID"]]];
  const bank = {schemaVersion:BANK_SCHEMA_VERSION, units:[{id:"u",name:"B U",textbook:"B"}],
    words:[{id:"local",unitId:"u",english:"test",chineseMeanings:["自訂"],partOfSpeech:"n.",
      source:{material:"local",page:null}, verificationStatus:"unverified", learning:{memoryTip:"tip"}}],
    quizSettings:{wordSettings:{},excludedPairs:[]}};
  const sync = () => prepareSheets(bank, parseSheetRanges(data,true));
  const result = sync();
  assert.deepEqual(result.bank,bank);
  const cache = new Map(JSON.parse(JSON.stringify([...result.studyRows])));
  const card = studyCard(bank.words[0],cache.get("local"));
  assert.equal(card.learning.memoryTip,"tip");
  assert.deepEqual(examplesFor(card),[{sentence:"A; B."}]);
  const ext = extensionsFor(card);
  assert.deepEqual(ext.collocations.map(c=>c.phrase),["one","two","three","four"]);
  assert.deepEqual(ext.synonyms.map(s=>s.word),["exam"]);
  assert.deepEqual(ext.antonyms,[]);
  assert.equal(bank.words[0].learning.examples,undefined);
  assert.equal(studyCard(bank.words[0],["different","stale"]),bank.words[0]);
  row.splice(11,4,"Updated.");
  assert.deepEqual(examplesFor(studyCard(bank.words[0],sync().studyRows.get("local"))),[{sentence:"Updated."}]);
  header.push("KK 音標", "例句中文翻譯", "搭配詞中文翻譯");
  row.splice(11, 1, "First.\r\nSecond.", "one; two；three", "", "", "[x]", "第一句。\n第二句。", "一;;三");
  const translated = () => studyCard(bank.words[0], JSON.parse(JSON.stringify(sync().studyRows.get("local"))));
  assert.deepEqual(examplesFor(translated()), [
    {sentence:"First.",translation:"第一句。"}, {sentence:"Second.",translation:"第二句。"}
  ]);
  assert.deepEqual(extensionsFor(translated()).collocations.map(c=>c.meaning), ["一","","三"]);
  const extra = {entries:{local:{examples:{a:{sentence:"First."}},collocations:["ONE"]}},schemaVersion:1};
  assert.equal(examplesFor(translated(),null,extra)[0].translation,"第一句。");
  assert.equal(extensionsFor(translated(),null,extra).collocations[0].meaning,"一");
  assert.equal(extra.entries.local.examples.a.translation,undefined);
  // The sync service sends the same columns without the header row.
  const direct = prepareSheets(bank, [data[0].slice(1), [[...row]], []]);
  assert.deepEqual(direct.studyRows, sync().studyRows);
  assert.equal(studyCard(bank.words[0], direct.studyRows.get("local")).kk, "[x]");
  const full = Array.from({length:18}, (_,i) => row[i] ?? "");
  assert.equal(completeStudyColumns([full, [...full.slice(0,10), ...Array(8).fill("")]]), true);
  for (const bad of [[], [full, full.slice(0,12)], [full, full.slice(0,10)], [full.slice(0,12)], [[...full,""]], [full, [...full.slice(0,17), null]], undefined])
    assert.equal(completeStudyColumns(bad), false);
  // Rows cached before phonetics were read show none.
  assert.equal(studyCard(bank.words[0], direct.studyRows.get("local").slice(0,7)).kk, "");
  assert.equal(studyCard(bank.words[0], undefined).kk, undefined);
  row.length = 16;
  assert.equal(examplesFor(translated())[0].translation, undefined);
  assert.equal(extensionsFor(translated()).collocations[0].meaning, "");
  row.length = 10;
  assert.equal(sync().studyRows.size,0);
  header[12] = "wrong";
  assert.throws(sync,/欄位/);
  header.length = 10;
  assert.throws(sync,/欄位/);
});

test("a KK header that is renamed, missing or repeated keeps the phonetics already on the device", async () => {
  const {studyCard, prepareSheets, parseSheetRanges, keepUnreadStudy} = await import("../sheets.js");
  const header = ["單字 ID", ...Array(8).fill(""), "舊紀錄 ID", "來源備註", "英文例句", "常用搭配詞", "同義字", "反義字", "KK 音標", "例句中文翻譯", "搭配詞中文翻譯"];
  const word = (id, english, example, kk, zh = "") => [id,"B","U",english,"義"+id,"n.","單字","","","","",example,"","","",kk,zh,""];
  // Same word under two IDs, one with only a phonetic, one whose example changes.
  const rows = [word("S1","mourn","One.","[mɔrn]","一。"), word("S2","mourn","Two.","[mɔrn]"), word("S3","tuna","","[ˈtunə]"), word("S4","cat","Old.","[kæt]","舊。")];
  const empty = {schemaVersion:1, units:[], words:[], quizSettings:{wordSettings:{},excludedPairs:[]}};
  const sync = (head, body, bank = empty, previous = new Map()) => {
    const data = parseSheetRanges([[["教材類別"],["B","U",String(body.length)]], [head,...body], [[...Array(11),"題目 ID"]]], true);
    const result = prepareSheets(bank, data);
    keepUnreadStudy(result, previous, data[3]);
    return {...result, unread:data[3]};
  };
  const kk = result => result.bank.words.map(w => studyCard(w, result.studyRows.get(w.id)).kk);
  const first = sync(header, rows);
  assert.deepEqual(first.unread, []);
  assert.deepEqual(kk(first), ["[mɔrn]","[mɔrn]","[ˈtunə]","[kæt]"]);
  const saved = new Map(JSON.parse(JSON.stringify([...first.studyRows])));
  const renamed = header.with(15,"KK音標"), missing = header.with(15,""), repeated = header.with(10,"KK 音標");
  for (const head of [renamed, missing, repeated]) {
    const next = sync(head, rows, first.bank, saved);
    assert.deepEqual(next.unread, ["KK 音標"]);
    assert.deepEqual(kk(next), kk(first));
    assert.deepEqual(next.bank, first.bank);
  }
  // Column deleted: later columns move left, examples still update.
  const cut = r => r.toSpliced(15,1);
  const changed = [rows[0], rows[1], rows[2], word("S4","cat","New.","[kæt]","新。")];
  const gone = sync(cut(header), changed.map(cut), first.bank, saved);
  assert.deepEqual(kk(gone), kk(first));
  assert.deepEqual([gone.studyRows.get("S4")[1], gone.studyRows.get("S4")[5]], ["New.","新。"]);
  // An old translation is not kept for a new example, and a word that left the Sheet is not revived.
  const noZh = sync(header.with(16,"中譯"), changed, first.bank, saved);
  assert.equal(noZh.studyRows.get("S1")[5], "一。");
  assert.ok(!noZh.studyRows.get("S4")[5]);
  assert.equal(sync(renamed, rows.slice(1), empty, saved).studyRows.has("S1"), false);
  // With a proper header an emptied cell is a real change.
  assert.deepEqual(kk(sync(header, [word("S1","mourn","One.",""), ...rows.slice(1)], first.bank, saved)), ["","[mɔrn]","[ˈtunə]","[kæt]"]);
});
