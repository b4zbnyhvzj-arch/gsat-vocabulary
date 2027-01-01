import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DAY, masteryRatio} from "../mastery.js";
import {analyze, filterReview, masteredOnCard, raiseReport} from "../review.js";
import {replaySenses, senseView} from "../sense-mastery.js";
import {reconcileCatalog, resolveEvent} from "../sense-model.js";

// 等級說明 tells learners what the levels do. Every rule and example in it is played here.
// When one of these fails, the text in index.html is wrong too.
const read = file => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const html = read("index.html"), sheet = html.match(/<dialog id="level-guide-sheet"[\s\S]*?<\/dialog>/)[0];
const plain = sheet.replace(/<(?:strong|span lang)[^>]*>|<\/(?:strong|span)>/g, "").replace(/<[^>]+>/g, "\n").replace(/\n\s+/g, "\n");
const says = text => assert.ok(plain.includes(text), "the guide no longer says: " + text);

const word = (id, meanings) => ({id, unitId: "u", english: id, partOfSpeech: "n.", chineseMeanings: meanings,
  source: {material: "s", page: null}, verificationStatus: "unverified"});
const bank = {schemaVersion: 1, units: [{id: "u", name: "U", textbook: "B"}],
  words: [word("harvest", ["收穫"]), word("address", ["地址", "處理"]), ...["river", "bridge", "garden", "pencil"].map(w => word(w, ["義" + w]))],
  quizSettings: {wordSettings: {}, excludedPairs: []}};
let n = 0;
const catalog = reconcileCatalog(bank, {sourceKey: "s", complete: true, studyRows: new Map(),
  kinds: new Map(), aliases: new Map(bank.words.map(w => [w.id, w.id])), content: {}, approved: []}, null, () => (++n).toString(16).padStart(32, "0"));
const MON = Date.parse("2026-01-05T04:00:00Z"); // a Monday in Taiwan
const [TUE, WED, THU, FRI, SAT] = [1, 2, 3, 4, 5];
let id = 0;
const answer = (day, isCorrect, extra = {}) => ({id: "a" + ++id, order: id, version: 2, wordId: "harvest", partOfSpeech: "n.",
  meaning: "收穫", skill: "zh-en", sessionId: "s" + id, mode: "基礎", first: true, attempt: 0, hinted: false, isCorrect,
  at: new Date(MON + day * DAY + id * 1000).toISOString(), ...extra});
const right = (day, extra) => answer(day, true, extra), wrong = (day, extra) => answer(day, false, extra);
const drill = {mode: "drill"}, retest = {mode: "smart", first: false, attempt: 1};
function look(events, wordId = "harvest") {
  const states = replaySenses({catalog, events, bindings: events.map(e => resolveEvent(e, catalog)).filter(Boolean), decisions: []});
  const report = raiseReport(analyze(bank, [], events, MON + 30 * DAY, catalog), masteredOnCard(bank, {catalog, states}));
  return {report, item: report.items.find(i => i.wordId === wordId), view: senseView(catalog.words.find(w => w.wordId === wordId), states)};
}
// The level on the card and the one behind the percentages.
const level = events => {
  const {item, view} = look(events);
  assert.equal(item.level, view.senses[0].level);
  return item.level;
};

test("the guide shows the same labels as the app", () => {
  const labels = [...sheet.matchAll(/class="badge badge-(lv\d|neutral)">([^<]+)</g)].map(m => [m[1], m[2]]);
  assert.deepEqual(labels, [["neutral", "尚未測驗"], ["lv0", "Lv0 待加強"], ["lv1", "Lv1 待加強"], ["lv2", "Lv2 鞏固中"], ["lv3", "Lv3 已掌握"]]);
  const code = read("app.js") + read("study.js"), rest = html.replace(sheet, "") + code;
  for (const file of ["app.js", "study.js"])
    assert.ok(read(file).includes(JSON.stringify(labels.slice(1).map(l => l[1])).replaceAll(",", ", ")), file);
  const terms = [...sheet.matchAll(/<dt>([^<]+)</g)].flatMap(m => m[1].split("、"));
  assert.equal(terms.length, 8);
  for (const name of [...terms, "立即加強錯題", "不確定", "曾經答錯", "全部單字", "掌握度", "進階學測型測驗"])
    assert.ok(plain.includes(name) && rest.includes(name), "not on any screen: " + name);
});

test("the guide stays in plain words", () => {
  for (const jargon of ["詞義", "首答", "獨立", "重播", "drill", "session", "事件", "證據鏈", "閾值", "門檻", "方向窗"])
    assert.ok(!plain.includes(jargon), jargon);
  assert.ok(!plain.includes("提示"), "the app offers no hints");
});

test("each level and its example", () => {
  says("例：harvest（收穫）剛加入單元，你還沒考過它。");
  assert.ok(!look([]).view.senses[0].tested && look([]).item.untested);
  says("例：星期一第一次考 harvest 就答錯。");
  assert.equal(level([wrong(0)]), 0);
  says("例：harvest 星期一的「中選英」答對，星期二和星期三的「中選英」都答錯。");
  const down = [right(0), wrong(TUE), wrong(WED)];
  assert.equal(level(down), 1);
  assert.equal(level([right(0, {skill: "en-zh"}), ...down.slice(1)]), 2, "why the example names the kind of question on Monday too");
  says("後來一直答錯");
  assert.equal(level([...down, wrong(THU)]), 0);
  says("例：星期一考 harvest 答對，馬上變成鞏固中。");
  assert.equal(level([right(0)]), 2);
  says("例：harvest 在星期一、星期三和下星期二各答對 1 次，下星期二就變成已掌握。");
  assert.deepEqual([1, 2, 3].map(k => level([right(0), right(WED), right(8)].slice(0, k))), [2, 2, 3]);
});

test("how a level rises", () => {
  says("只要答對就算，同一天也可以");
  for (const extra of [retest, drill, {mode: "smart"}, {mode: "daily"}, {}]) assert.equal(level([wrong(0), right(0, extra)]), 2);
  says("中間答錯也不會把之前的天數歸零");
  assert.equal(level([right(0), wrong(TUE), right(WED), wrong(THU), right(FRI)]), 3);
  says("當天第一次就答對，才算 1 天");
  assert.equal(level([wrong(0), right(0), right(TUE), right(WED)]), 2);
  says("它們可以讓你回到鞏固中，但不會讓你更接近已掌握");
  for (const extra of [retest, drill, {skill: "cloze", mode: "進階"}]) assert.equal(level([0, 1, 2, 3, 4].map(day => right(day, extra))), 2);
  says("例：星期一第一次考 harvest 答錯，接著按「立即加強錯題」答對，當天就是鞏固中，但星期一不算 1 天。之後在星期二、星期四和星期六各答對 1 次，星期六就是已掌握。");
  const week = [wrong(0), right(0, drill), right(TUE), right(THU), right(SAT)];
  assert.deepEqual([2, 3, 4, 5].map(k => level(week.slice(0, k))), [2, 2, 2, 3]);
});

test("how a level falls", () => {
  says("按「不確定」和答錯一樣");
  assert.equal(level([right(0), wrong(TUE, {unsure: true}), wrong(WED, {unsure: true})]), 1);
  const known = [right(0), right(TUE), right(WED)];
  says("已經在 3 個不同的日子答對的話，之後某一天，第一次作答就答錯，才會變回鞏固中。換一天，第一次作答就答對，便恢復已掌握");
  says("如果已經在 3 個不同的日子答對過，換一天，第一次就答對，便會恢復");
  says("如果當天第一次已經答對，後來在另一輪才答錯，不會降");
  for (const skill of ["zh-en", "en-zh", "spelling"]) {
    assert.equal(level([...known, wrong(FRI, {skill})]), 2);
    assert.equal(level([...known, wrong(FRI, {skill}), right(SAT, {skill})]), 3);
    assert.equal(level([...known, wrong(FRI, {skill}), wrong(SAT, {skill}), right(SAT, {skill})]), 2, "the first answer of that other day");
    assert.equal(level([...known, wrong(WED, {skill})]), 3, "another round on the third day itself");
    assert.equal(level([...known, right(FRI), wrong(FRI, {skill})]), 3, "another round on a later day");
  }
  assert.ok(!plain.includes("已掌握答錯 1 次就會"), "a miss alone is not enough");
  says("例：harvest 已經在 3 個不同的日子答對，變成已掌握。星期五第一次考就答錯，變回鞏固中。星期六第一次考就答對，又是已掌握。");
  assert.equal(level([...known, wrong(FRI), right(FRI)]), 2, "not on the same day");
  assert.equal(level([...known, wrong(FRI), right(SAT)]), 3);
  says("只答錯 1 次不會降。同一種題型最近 3 次錯了 2 次，才可能變回待加強");
  // 「可能」: a meaning that was mastered early keeps the level a little longer.
  assert.equal(look([...early(), wrong(TUE), wrong(WED)]).view.senses[0].level, 2);
  assert.equal(level([right(0), wrong(TUE)]), 2);
  assert.equal(level([right(0), wrong(TUE), wrong(WED, {skill: "en-zh"})]), 2, "another kind of question");
  assert.equal(level([right(0), wrong(TUE), right(WED), wrong(THU)]), 1);
  says("如果已經在 3 個不同的日子答對過，就不會再掉到待加強");
  assert.equal(level([...known, ...[3, 4, 5, 6, 7].map(day => wrong(day))]), 2);
  says("重測、「立即加強錯題」和進階學測型測驗就算答錯，也不會降級");
  for (const extra of [retest, drill, {skill: "cloze", mode: "進階"}]) {
    assert.equal(level([...known, wrong(FRI, extra), wrong(SAT, extra)]), 3);
    assert.equal(level([right(0), ...[1, 2, 3].map(day => wrong(day, extra))]), 2);
  }
});

test("a word with several meanings", () => {
  says("「地址」已掌握，「處理」還在鞏固中，整個單字就還是鞏固中，單字卡上會寫「已掌握 1／2 義」。");
  const of = (meaning, day) => right(day, {wordId: "address", meaning});
  const rows = [of("地址", 0), of("地址", 1), of("地址", 2), of("處理", 2)];
  const some = look(rows, "address");
  assert.deepEqual([some.view.senses.map(s => s.level), some.view.mastered, some.view.total, some.item.category], [[3, 2], 1, 2, "consolidating"]);
  says("「填中文」只算你寫對的那個意思，智慧測驗裡的填中文題也一樣。其他意思的等級不會變。");
  const typed = look([...rows.slice(0, 2), right(3, {wordId: "address", meaning: "處理", skill: "meaning", mode: "自適應"})], "address");
  assert.deepEqual(typed.view.senses.map(s => s.level), [2, 2]);
  assert.deepEqual(look([right(0, {wordId: "address", meaning: "處理", skill: "meaning", mode: "自適應"})], "address").view.senses.map(s => s.level), [0, 2]);
  const all = look([...rows, of("處理", 3), of("處理", 4)], "address");
  assert.deepEqual([all.view.mastered, all.item.category], [2, "mastered"]);
});

// Seven right answers on Monday, the last one spelled, and one on Tuesday.
const early = extra => [...Array.from({length: 6}, () => right(0, extra)), right(0, {...extra, skill: "spelling"}), right(TUE, extra)];

test("mastered early: rises in two days, falls more easily, and every number follows the card", () => {
  const card = level;
  says("可能第 2 天就變成已掌握");
  says("例：星期一考了 harvest 很多次，包括拼字，全部答對。星期二又答對，可能當天就變成已掌握。");
  assert.deepEqual([card(early().slice(0, -1)), card(early())], [2, 3]);
  says("就算當天第一次答對，後來在另一輪答錯，那個意思也會變回鞏固中");
  assert.equal(card([...early(), wrong(TUE)]), 2);
  says("降級後可能要多答對幾天，才會回到已掌握");
  says("還沒湊滿 3 天的話，可能要多答對幾天");
  // Monday began with a miss, so only Tuesday counts as a day. One more right day is not enough.
  const slow = [wrong(0), ...early(), wrong(WED), right(THU), right(FRI)];
  assert.deepEqual([-3, -2, -1, slow.length].map(end => card(slow.slice(0, end))), [3, 2, 2, 3]);
  says("單元、首頁和錯題本的數字，也會跟著單字卡一起算");
  says("單字卡會寫「已掌握 2／2 義」，算百分比時，這個字也算 1 個");
  const both = ["地址", "處理"].flatMap(meaning => early({wordId: "address", meaning}));
  const {view, item, report} = look(both, "address");
  assert.deepEqual([view.mastered, view.total, item.category], [2, 2, "mastered"]);
  assert.equal(filterReview(report, {view: "all"}).stats.masteryRatio, 1 / bank.words.length);
  assert.equal(look(early()).item.category, "mastered", "a word with one meaning too");
  says("整個單字通常也會跟著變回鞏固中，算百分比時只算半個");
  const less = look([...both, wrong(TUE, {wordId: "address", meaning: "地址"})], "address");
  assert.deepEqual([less.view.mastered, less.item.category], [1, "consolidating"]);
  assert.equal(filterReview(less.report, {view: "all"}).stats.masteryRatio, .5 / bank.words.length);
  assert.ok(!plain.includes("還不會把它算成已掌握"));
  says("每個意思都湊滿 3 個不同的日子答對後，就和一般情況一樣了");
  const full = [...both, ...["地址", "處理"].map(meaning => right(WED, {wordId: "address", meaning}))];
  assert.equal(look(full, "address").item.category, "mastered");
  assert.equal(look([...full, wrong(WED, {wordId: "address", meaning: "地址"})], "address").view.mastered, 2);
});

test("the percentages and the questions", () => {
  says("單元有 10 個字，2 個已掌握，4 個鞏固中");
  assert.equal(masteryRatio({total: 10, mastered: 2, consolidating: 4}), .4);
  says("一天答對再多次，也只算 1 天");
  assert.equal(level(Array.from({length: 4}, () => right(0))), 2);
  says("也可能是在重測、「立即加強錯題」或進階學測型測驗裡答對，這些本來就不算天數。這兩種情況都會讓你回到鞏固中");
  for (const extra of [retest, drill, {skill: "cloze", mode: "進階"}]) {
    const two = [wrong(0), right(TUE), right(WED)];
    assert.deepEqual([level([wrong(0), right(0, extra)]), level([...two, right(THU, extra)]), level([...two, right(THU, extra), right(FRI)])], [2, 2, 3]);
  }
  says("在一般測驗、智慧測驗或錯題複習裡，第一次就答對，就會多算 1 天");
  for (const mode of ["基礎", "多單元", "拼字", "自適應", "daily", "smart", "weak", "custom"]) assert.equal(level([right(0), right(TUE), right(WED, {mode})]), 3, mode);
  says("首頁和錯題本的「掌握度」只算你曾經答錯的字");
  says("只要曾經答錯，就會一直留在錯題本");
  const {report} = look([wrong(0), right(TUE), right(WED), right(THU), right(0, {wordId: "river", meaning: "義river"})]);
  const {items, stats} = filterReview(report);
  assert.deepEqual([items.map(i => i.wordId), stats.total, stats.mastered], [["harvest"], 1, 1]);
  assert.equal(filterReview(report, {view: "all"}).stats.total, bank.words.length);
});

test("it opens only from a tap", () => {
  assert.equal(html.match(/data-level-guide/g).length, 3); // home, 錯題本, settings
  assert.equal(read("study.js").match(/head\.append\(levelHelp\(\)\)/g).length, 1);
  assert.equal(read("app.js").match(/levelGuide\.showModal/g).length, 1);
});
