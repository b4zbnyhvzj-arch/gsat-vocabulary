// Checks the list of accepted Chinese meanings (data/meaning-answers.json) against a word bank.
//   node scripts/check-meaning-answers.mjs [senses.json] [--strict]
// senses.json is [{english,pos,meaning}, …] of the current bank. It is private: keep it out of
// the repository. Without it only the list itself is checked, so senses that have no list, or
// share a phrasing, cannot be found.
// Lists: senses with no phrasing, phrasings repeated inside one sense, simplified
// characters, phrasings shared by two senses of one word, and entries no sense uses.
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {acceptedKeys, entryKey, phrasingsFor} from "../meaning-match.js";

// Big5 levels 1 and 2 hold every character of standard Taiwan text. A few simplified
// forms also sit in level 2 or double as a rare traditional character.
const big5 = new Set();
for (let hi = 0xa4; hi <= 0xf9; hi++) for (let lo = 0x40; lo <= 0xfe; lo++) {
  if (lo > 0x7e && lo < 0xa1 || hi === 0xc6 && lo > 0x7e || hi === 0xc7 || hi === 0xc8 || hi === 0xf9 && lo > 0xd5) continue;
  big5.add(new TextDecoder("big5").decode(Uint8Array.of(hi, lo)));
}
const TWINS = new Set("体号礼万与个虫党旧灵丰担胆迁术朴听厅亏朱价仆伙优腊蜡适苹猎确痒纤种听烛独奋夸凭坏坝块坛斗云丑");
const TRADITIONAL_USE = new Set("朱伙斗云丑朴仆");
export const simplified = text => [...text].filter(c => /\p{Script=Han}/u.test(c) && !"獁礴".includes(c) && (!big5.has(c) || TWINS.has(c) && !TRADITIONAL_USE.has(c)));

export function checkAnswers(answers, senses) {
  const report = {senses: 0, phrasings: 0, missing: [], repeated: [], simplified: [], shared: [], unused: []};
  const used = new Map(), words = new Map();
  for (const sense of senses) {
    const id = entryKey(sense.english, sense);
    if (used.has(id)) continue;
    used.set(id, sense);
    const list = phrasingsFor(answers, sense.english, sense), label = `${sense.english} ${sense.pos} ${sense.meaning}`;
    report.senses++;
    report.phrasings += list.length;
    if (!list.length) report.missing.push(label);
    const gloss = acceptedKeys(sense.meaning, sense.pos), seen = new Set();
    for (const text of list) {
      const keys = [...acceptedKeys(text, sense.pos)];
      if (!keys.length || keys.every(k => gloss.has(k) || seen.has(k))) report.repeated.push(`${label}: ${text}`);
      keys.forEach(k => seen.add(k));
      if (simplified(text).length) report.simplified.push(`${label}: ${text}`);
    }
    if (!words.has(sense.english)) words.set(sense.english, []);
    words.get(sense.english).push({label: `${sense.pos} ${sense.meaning}`, keys: new Set([...gloss, ...seen])});
  }
  for (const [english, list] of words) for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const both = [...list[i].keys].filter(k => list[j].keys.has(k));
    if (both.length) report.shared.push(`${english}: ${list[i].label} ↔ ${list[j].label}: ${both.join("、")}`);
  }
  for (const [key, text] of Object.entries(answers.answers)) if (!used.has(key)) report.unused.push(`${key} ${text}`);
  return report;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const json = url => JSON.parse(readFileSync(url, "utf8"));
  const answers = json(new URL("../data/meaning-answers.json", import.meta.url));
  const file = process.argv.slice(2).find(a => !a.startsWith("--"));
  let report;
  if (file) report = checkAnswers(answers, json(file));
  else {
    // The keys do not tell the words, so only each entry by itself can be checked.
    const lists = Object.entries(answers.answers).map(([key, text]) => [key, text.split("/")]);
    const each = (list, bad) => list.flatMap(([key, texts]) => texts.filter(bad).map(text => `${key}: ${text}`));
    report = {senses: lists.length, phrasings: lists.flatMap(([, texts]) => texts).length,
      missing: lists.filter(([, texts]) => !texts.some(Boolean)).map(([key]) => key),
      repeated: each(lists, (text, i, all) => all.indexOf(text) !== i),
      simplified: each(lists, text => simplified(text).length), shared: [], unused: []};
    console.log("No senses file: only the list itself is checked.");
  }
  console.log(`${report.senses} senses, ${report.phrasings} phrasings`);
  for (const [name, title] of [["missing", "No list (bank gloss only)"], ["repeated", "Repeated phrasing"], ["simplified", "Simplified characters"],
    ["shared", "Same phrasing for two senses of one word (allowed; the fixed order decides)"], ["unused", "Entry no sense uses"]]) {
    console.log(`\n${title}: ${report[name].length}`);
    for (const line of report[name]) console.log("  " + line);
  }
  if (process.argv.includes("--strict") && (report.missing.length || report.repeated.length || report.simplified.length)) process.exitCode = 1;
}
