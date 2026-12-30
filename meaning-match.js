// Judges a typed Chinese meaning against the senses of one English word.
// Offline and pure: no network, no fuzzy "contains", no edit distance. Two texts
// are the same answer only when they are equal after the rules in this file.
import {normalizeGloss} from "./sense-model.js";

// Same character, two common ways to write it in Taiwan (or an input-method variant).
const VARIANTS = new Map(Object.entries({臺:"台",裏:"裡",羣:"群",啓:"啟",祕:"秘",汙:"污",麪:"麵",着:"著",牀:"床",銹:"鏽",
  鋭:"銳",説:"說",脱:"脫",悦:"悅",閲:"閱",喫:"吃",佔:"占",佈:"布",週:"周",劃:"畫",份:"分",鈎:"鉤",菸:"煙",贊:"讚",迴:"回",游:"遊",
  舖:"鋪",姊:"姐",妳:"你",証:"證",註:"注",儘:"盡",慾:"欲",獃:"呆",嚐:"嘗",嘆:"歎",砲:"炮",賬:"帳",峯:"峰",烟:"煙",隣:"鄰",麽:"麼",衞:"衛",
  溼:"濕",蹤:"踪",彷:"仿",彿:"佛",鑑:"鑒",晒:"曬",躭:"耽",恒:"恆",污:"污",慄:"栗",燻:"熏",琺:"法",痲:"麻",癡:"痴",舘:"館",吋:"寸"}));
// A single one of these says nothing about a meaning, whatever the bank holds.
const FUNCTION_WORDS = new Set("的地得了著過是在和與跟及或而但且也都就才又再還很更最太不沒無非未勿有把將被讓使令給對向從由到至於以為因所之其此這那個們嗎呢吧啊呀喔哦嘛");
const NEGATION = /[不沒無非未勿別否反]/u;
const SEPARATORS = /[;；、,，/／|｜\n]+/u;
const BRACKETS = /[(（〔\[【「『《〈{]([^()（）〔〕[\]【】「」『』《》〈〉{}]*)[)）〕\]】」』》〉}]/gu;
// Stand-ins for "somebody / something": …, A, B, V-ing, sb/sth, 某人, 某事.
const STAND_IN = /(?:…|⋯|\.{2,}|。{2,}|·{2,}|~+|做某事|某人|某事物?|某物|(?<![A-Za-z])(?:V-ing|sb\.?|sth\.?|[ABNOSVX])(?![A-Za-z]))+/u;
const STAND_IN_ALL = new RegExp(STAND_IN.source, "gu");
// 被 and 受 stay: without them "replaced by" would read as "replace".
const PREPOSITION = "(?:把|將|對於|對|與|跟|和|以|為|在|從|向|給|幫|替|於|使|令)?";
const WITH_PREPOSITION = new RegExp(PREPOSITION + STAND_IN.source, "gu");
const OPENING = new RegExp("^\\s*" + PREPOSITION + STAND_IN.source, "u");
const NOT_CAUSATIVE = /^(?:使用|使命|使者|使節|使徒|使館|使勁|使喚|使得|讓步|讓渡|讓位|讓與|讓開|令人|使人)/u;
const CAUSES_FEELING = /^(?:使人|令人|讓人)/u;
const NOT_SUFFIX_HUA = /(?:文化|變化|消化|溶化|融化|熔化|進化|退化|火化|風化|教化|石化|焚化|孵化|感化|造化|氧化|催化)$/u;
const length = text => [...text].length;

const tidy = text => [...text.normalize("NFKC")].map(c => VARIANTS.get(c) ?? c).join("")
  .replace(/[\s\p{P}\p{S}\u200b-\u200d\ufeff]/gu, "").toLowerCase();

// Endings that change the grammar, not the meaning. `pos` keeps 目的地 a noun.
function plain(text, pos) {
  let s = text;
  // 令人羨慕的 is said of what 羨慕的 people look at, so an adjective keeps it.
  if (CAUSES_FEELING.test(s) && length(s) >= 4) s = /^adj/u.test(pos ?? "") ? "令人" + s.slice(2) : s.slice(2);
  else if (/^[使讓令]/u.test(s) && !NOT_CAUSATIVE.test(s) && length(s) >= 3) s = s.slice(1);
  if (/的$/u.test(s) && !/(?:目|標|鵠|中)的$/u.test(s) && length(s) >= 2) s = s.slice(0, -1);
  else if (/^(?:adj|adv|phr)/u.test(pos ?? "") && /[地得]$/u.test(s) && !/(?:本|當|各|外|內|產|勝|園|境|餘|場|基|土|陸|懂|值|難|獲|取|曉|記|覺|捨|舍)[地得]$/u.test(s) && length(s) >= 3) s = s.slice(0, -1);
  else if (/^(?:v|phr)/u.test(pos ?? "") && /了$/u.test(s) && !/[為除]了$/u.test(s) && length(s) >= 3) s = s.slice(0, -1);
  // "滲進去" says no more than "滲進".
  if (/^(?:v|phr)/u.test(pos ?? "") && /[進出上下回過起][來去]$/u.test(s) && length(s) >= 3) s = s.slice(0, -1);
  if (/化$/u.test(s) && !NOT_SUFFIX_HUA.test(s) && length(s) >= 3) s = s.slice(0, -1);
  return sameWords(s, pos);
}

// Words that can stand for each other, written one way on both sides: 跌至 and 跌到, 拳師犬 and
// 拳師狗, 展示才能的舞台 and 展示才能舞台, 申請者 and 申請的人 and 申請人.
function sameWords(text, pos) {
  let s = text.replace(/(?<=.)至/gu, "到").replace(/犬/gu, "狗").replace(/(?:具有|擁有)(?=..)/gu, "有");
  if (length(s) >= 4) s = s.replace(/(?<=.)(?<!目)的(?=.)/gu, "");
  return /^n/u.test(pos ?? "") && length(s) >= 3 ? s.replace(/者$/u, "人") : s;
}

// Words a learner may add without changing the answer. Only taken from what was typed, never
// from what is accepted: 很大 is right for 大, but 大 is not right for 很大.
const DEGREE = /^(?:非常|十分(?![鐘之])|很|(?:極為|極度|極其|特別|格外|相當(?!於))(?=..))(?=.)/u,
  DOING = /^(?:進行|加以|予以|提出|做出|作出|給予|發出)(?=..)/u,
  // Somebody or something the learner put in: 把兩者分開, 麻煩別人, 號召某人去做.
  OBJECT = /^[把將](?:兩者|二者|別人|他人|某人|人|東西|事情|[它他她]們?)(?=..)|(?<=..)(?:別人|他人|去做)$/gu,
  ONE = /^一[種個隻位名件條張座間家類本把台輛棵朵](?=..)/u;
function withoutOpening(key, pos) {
  const text = key.replace(DEGREE, "");
  if (/^(?:v|phr)/u.test(pos ?? "")) return text.replace(OBJECT, "").replace(DOING, "");
  return /^n/u.test(pos ?? "") ? text.replace(ONE, "") : text;
}

// "把A比作B" is the same answer as "比作"; "（使）改變" the same as "改變" and "使改變".
// `exact` is the text as written, `loose` without the endings above.
function keysOf(part, pos) {
  const exact = new Set(), loose = new Set();
  for (const text of [part, part.replace(OPENING, ""), part.replace(WITH_PREPOSITION, "")]) {
    const whole = tidy(text.replace(STAND_IN_ALL, "")), key = plain(whole, pos);
    if (!key || FUNCTION_WORDS.has(key) || key.startsWith("的")) continue;
    exact.add(whole);
    loose.add(key);
  }
  return {exact, loose};
}
const wide = text => text.normalize("NFKC");
const withoutNotes = text => wide(text).replace(BRACKETS, "");
const withNotes = text => wide(text).replace(BRACKETS, (_, note) => SEPARATORS.test(note) ? "" : note);

// Every accepted form of bank glosses or of phrasings from the list.
function accepted(texts, pos) {
  const all = {exact: new Set(), loose: new Set()};
  for (const text of texts) for (const form of new Set([withoutNotes(text), withNotes(text)]))
    for (const part of form.split(SEPARATORS)) {
      const keys = keysOf(part, pos);
      for (const kind of ["exact", "loose"]) for (const key of keys[kind]) all[kind].add(key);
      // The other way round is taken: 驚訝 for 令人驚訝的.
      if (/^adj/u.test(pos ?? "")) for (const key of keys.loose) if (/^令人../u.test(key)) all.loose.add(key.slice(2));
    }
  return all;
}
export const acceptedKeys = (text, pos) => accepted([text], pos).loose;

// What the learner typed, one entry per meaning they listed. A note in brackets is
// dropped only when it cannot turn the answer around.
function typedParts(text) {
  const form = wide(text).replace(BRACKETS, (all, note) => NEGATION.test(note) ? note : "");
  return (tidy(form) ? form : wide(text)).split(SEPARATORS).map(part => part.trim()).filter(part => tidy(part));
}

export const answerKey = sense => `${sense.pos}|${normalizeGloss(sense.meaning)}`;
// The list is a public file and the word bank is not. So an entry is named by a number
// made from the headword, part of speech and gloss (cyrb53), never by their text.
export function entryKey(english, sense) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (const c of `${english.trim()}\t${answerKey(sense)}`) {
    const n = c.codePointAt(0);
    a = Math.imul(a ^ n, 2654435761);
    b = Math.imul(b ^ n, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
// Phrasings for exactly this headword, part of speech and gloss. A new or reworded
// gloss has no entry, so an old list can never judge it.
export function phrasingsFor(answers, english, sense) {
  const list = answers?.schemaVersion === 1 ? answers.answers : null, key = entryKey(english, sense);
  const value = list && Object.hasOwn(list, key) ? list[key] : null;
  return typeof value === "string" ? value.split("/").filter(Boolean) : [];
}

// senses: [{pos, meaning, accepted: string[], own?: boolean}] in bank order.
// Returns the index of the sense that gets the credit, or -1.
// When several senses fit, the fixed order is: the same text before the same text without its
// endings, then the bank's own gloss before a listed phrasing, then the row the question was
// drawn from (`own`), then bank order. Every sense is compared before the next step.
export function matchMeaning(typed, senses) {
  const parts = typeof typed === "string" && typed.length <= 200 ? typedParts(typed) : [];
  if (!parts.length) return -1;
  const table = senses.map(s => ({pos: s.pos, gloss: accepted([s.meaning], s.pos), listed: accepted(s.accepted ?? [], s.pos)}));
  const has = (keys, set) => [...keys].some(k => set.has(k));
  // 清楚明白 for a sense that takes both 清楚 and 明白: nothing but right answers, one after the other.
  const pair = (key, set) => {
    const text = [...key];
    for (let i = 2; i <= text.length - 2; i++) {
      const rest = text.slice(i).join("");
      if (set.has(text.slice(0, i).join("")) && (set.has(rest) || (/^[又且而並和與及]/u.test(rest) && length(rest) >= 3 && set.has(rest.slice(1))))) return true;
    }
    return false;
  };
  const rank = part => {
    const found = [];
    table.forEach(({pos, gloss, listed}, index) => {
      const {exact, loose} = keysOf(part, pos), more = [...loose].map(k => withoutOpening(k, pos)).filter(k => k && !FUNCTION_WORDS.has(k));
      const all = new Set([...gloss.loose, ...listed.loose]);
      const level = has(exact, gloss.exact) ? 0 : has(exact, listed.exact) ? 1 : has(loose, gloss.loose) ? 2 : has(loose, listed.loose) ? 3 :
        has(more, gloss.loose) ? 4 : has(more, listed.loose) ? 5 : more.some(k => pair(k, all)) ? 6 : 7;
      if (level < 7) found.push({index, order: [level, senses[index].own ? 0 : 1, index]});
    });
    return found;
  };
  const best = found => found.reduce((a, b) => {
    const at = a.order.findIndex((n, i) => n !== b.order[i]);
    return at < 0 || a.order[at] < b.order[at] ? a : b;
  }).index;
  const whole = rank(parts.join(""));
  // Several meanings at once: each one has to be right.
  const each = parts.map(part => {
    const found = rank(part);
    if (found.length) return found;
    const words = part.split(/\s+/u).filter(Boolean).map(rank);
    return words.length > 1 && words.every(w => w.length) ? words.flat() : [];
  });
  if (each.every(found => found.length)) return best(each.flat());
  return parts.length === 1 && whole.length ? best(whole) : -1;
}
