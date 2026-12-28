import {readEnglish, stopSpeech} from "./pronunciation.js";
import {senseView} from "./sense-mastery.js";

// app.js opens the explanation for every element with data-level-guide.
function levelHelp() {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "level-help";
  button.dataset.levelGuide = "";
  button.setAttribute("aria-haspopup", "dialog");
  button.setAttribute("aria-label", "等級說明");
  button.textContent = "?";
  return button;
}
const SENSE_MASTERY_LABELS = ["Lv0 待加強", "Lv1 待加強", "Lv2 鞏固中", "Lv3 已掌握"];

const isRecord = value => typeof value === "object" && value !== null && !Array.isArray(value);
const hasText = value => typeof value === "string" && value.trim().length > 0;
const cleanText = value => (hasText(value) ? value.trim() : "");
const VALID_STATUSES = new Set(["familiar", "unfamiliar"]);
const numberFormat = new Intl.NumberFormat("zh-TW");

export function session(words, saved, random = Math.random) {
  const byId = new Map(words.map(w => [w.id, w]));
  let order = [...byId.keys()];
  if (saved?.random) {
    const kept = new Set(Array.isArray(saved.order) ? saved.order.filter(id => byId.has(id)) : []);
    order = [...kept, ...order.filter(id => !kept.has(id))];
  } else if (saved === "shuffle") {
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
  }
  return {cards: order.map(id => byId.get(id)), index: Math.max(0, order.indexOf(saved?.id))};
}

function resolveEntry(word, aliases, content) {
  if (content?.schemaVersion !== 1 || !isRecord(content.entries)) return null;
  const id = aliases?.get(word.id) ?? word.id;
  return isRecord(content.entries[id]) ? content.entries[id]
    : (isRecord(content.entries[word.id]) ? content.entries[word.id] : null);
}

export function examplesFor(word, aliases, content, questions = []) {
  const id = aliases?.get(word.id) ?? word.id;
  const entry = resolveEntry(word, aliases, content);
  const rows = Object.values(entry?.examples ?? {});
  const examples = rows.filter(row => hasText(row?.sentence));

  for (const row of word?.learning?.examples ?? []) {
    if (!hasText(row?.en)) continue;
    const sentence = row.en.trim();
    const existing = examples.findIndex(item => item.sentence === sentence);
    if (existing >= 0 && !hasText(examples[existing].translation) && hasText(row.zh)) {
      examples[existing] = {...examples[existing], translation: row.zh.trim()};
    } else if (existing < 0) {
      examples.push({sentence, ...(hasText(row.zh) ? {translation: row.zh.trim()} : {})});
    }
  }

  for (const q of questions) {
    if (q?.wordId !== id && q?.wordId !== word.id) continue;
    if (!hasText(q.sentence) || q.sentence.split("{{blank}}").length !== 2) continue;
    if (!hasText(q.choices?.[0])) continue;
    const sentence = q.sentence.replace("{{blank}}", () => q.choices[0]);
    if (!examples.some(row => row.sentence === sentence)) examples.push({...q, sentence});
  }
  return examples;
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function collectTargetForms(english, verbForms) {
  const base = cleanText(english);
  if (!base) return [];
  const forms = new Set([base]);
  if (verbForms) {
    if (hasText(verbForms.base)) forms.add(verbForms.base.trim());
    if (hasText(verbForms.past)) forms.add(verbForms.past.trim());
    if (hasText(verbForms.pastParticiple)) forms.add(verbForms.pastParticiple.trim());
  }
  if (/^[a-z]+$/i.test(base)) {
    const lower = base.toLowerCase();
    forms.add(lower + "s");
    forms.add(lower + "es");
    forms.add(lower + "ed");
    forms.add(lower + "d");
    forms.add(lower + "ing");
    if (lower.endsWith("e") && lower.length > 2) forms.add(lower.slice(0, -1) + "ing");
    if (lower.endsWith("y") && lower.length > 2 && !/[aeiou]y$/.test(lower)) {
      forms.add(lower.slice(0, -1) + "ies");
      forms.add(lower.slice(0, -1) + "ied");
    }
  }
  return [...forms].sort((a, b) => b.length - a.length);
}

export function highlightTargetSegments(sentence, english, verbForms) {
  if (!hasText(sentence)) return [];
  const forms = collectTargetForms(english, verbForms);
  if (!forms.length) return [{text: sentence, highlight: false}];
  const pattern = new RegExp(`(?<![A-Za-z])(${forms.map(escapeRegExp).join("|")})(?![A-Za-z])`, "gi");
  const segments = [];
  let cursor = 0;
  let match;
  while ((match = pattern.exec(sentence)) !== null) {
    if (match.index > cursor) segments.push({text: sentence.slice(cursor, match.index), highlight: false});
    segments.push({text: match[0], highlight: true});
    cursor = match.index + match[0].length;
    if (!match[0].length) break;
  }
  if (cursor < sentence.length) segments.push({text: sentence.slice(cursor), highlight: false});
  return segments.length ? segments : [{text: sentence, highlight: false}];
}

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (isRecord(value)) return Object.values(value);
  return [];
}

function normalizeDerivatives(...sources) {
  const seen = new Set();
  const out = [];
  for (const list of sources) {
    for (const item of asArray(list)) {
      const normalized = typeof item === "string"
        ? (hasText(item) ? {word: item.trim(), partOfSpeech: "", meaning: ""} : null)
        : (isRecord(item) && hasText(item.word)
          ? {
            word: item.word.trim(),
            partOfSpeech: cleanText(item.partOfSpeech ?? item.pos),
            meaning: cleanText(item.meaning ?? item.zh),
          } : null);
      if (!normalized) continue;
      const key = `${normalized.word.toLowerCase()}|${normalized.partOfSpeech}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(normalized);
    }
  }
  return out;
}

function normalizeTerms(...sources) {
  const seen = new Set();
  const out = [];
  for (const list of sources) {
    for (const item of asArray(list)) {
      const normalized = typeof item === "string"
        ? (hasText(item) ? {word: item.trim(), meaning: ""} : null)
        : (isRecord(item) && hasText(item.word)
          ? {word: item.word.trim(), meaning: cleanText(item.meaning ?? item.zh)} : null);
      if (!normalized) continue;
      const key = normalized.word.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(normalized);
    }
  }
  return out;
}

function normalizeCollocations(...sources) {
  const seen = new Map();
  const out = [];
  for (const list of sources) {
    for (const item of asArray(list)) {
      const normalized = typeof item === "string"
        ? (hasText(item) ? {phrase: item.trim(), meaning: ""} : null)
        : (isRecord(item) && hasText(item.phrase ?? item.pattern ?? item.text)
          ? {
            phrase: cleanText(item.phrase ?? item.pattern ?? item.text),
            meaning: cleanText(item.meaning ?? item.translation ?? item.zh),
          } : null);
      if (!normalized) continue;
      const key = normalized.phrase.toLowerCase();
      const existing = seen.get(key);
      if (existing) {
        if (!existing.meaning) existing.meaning = normalized.meaning;
        continue;
      }
      seen.set(key, normalized);
      out.push(normalized);
    }
  }
  return out;
}

function normalizeConfusables(...sources) {
  const seen = new Set();
  const out = [];
  for (const list of sources) {
    for (const item of asArray(list)) {
      const normalized = typeof item === "string"
        ? (hasText(item) ? {word: item.trim(), partOfSpeech: "", meaning: "", note: ""} : null)
        : (isRecord(item) && hasText(item.word)
          ? {
            word: item.word.trim(),
            partOfSpeech: cleanText(item.partOfSpeech ?? item.pos),
            meaning: cleanText(item.meaning ?? item.zh),
            note: cleanText(item.note ?? item.diff),
          } : null);
      if (!normalized) continue;
      const key = normalized.word.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(normalized);
    }
  }
  return out;
}

function joinTextParts(...values) {
  const parts = [];
  for (const value of values) {
    if (typeof value === "string" && hasText(value)) {
      parts.push(value.trim());
    } else if (Array.isArray(value)) {
      for (const item of value) {
        if (hasText(item)) parts.push(item.trim());
        else if (isRecord(item) && hasText(item.text ?? item.note)) parts.push(cleanText(item.text ?? item.note));
      }
    }
  }
  return [...new Set(parts)].join(" · ");
}

/**
 * Merges optional extended study content from both data/study-content.json
 * (STUDY.md fields) and optional word.learning fields in bank.js.
 */
export function extensionsFor(word, aliases, content) {
  const entry = resolveEntry(word, aliases, content) ?? {};
  const learning = isRecord(word?.learning) ? word.learning : {};

  const ipa = cleanText(entry.ipa);
  const englishDefinition = cleanText(entry.englishDefinition ?? entry.definition ?? learning.englishDefinition);
  const derivatives = normalizeDerivatives(entry.derivatives, entry.wordFamily, learning.derivatives);
  const collocations = normalizeCollocations(entry.collocations, entry.phrases, entry.patterns, learning.collocations);
  const synonyms = normalizeTerms(entry.synonyms, learning.synonyms);
  const antonyms = normalizeTerms(entry.antonyms, learning.antonyms);
  const confusables = normalizeConfusables(entry.confusables, learning.confusables);
  const memoryTip = joinTextParts(entry.memoryTip, entry.hints, entry.morphemes, learning.memoryTip);

  const hasExtensions = Boolean(
    englishDefinition || derivatives.length || collocations.length ||
    synonyms.length || antonyms.length || confusables.length || memoryTip
  );

  return {
    ipa,
    englishDefinition,
    derivatives,
    collocations,
    synonyms,
    antonyms,
    confusables,
    memoryTip,
    hasExtensions,
  };
}

export function sanitizeStatuses(raw) {
  const clean = {};
  if (!isRecord(raw)) return clean;
  for (const [wordId, value] of Object.entries(raw)) {
    if (hasText(wordId) && VALID_STATUSES.has(value)) clean[wordId] = value;
  }
  return clean;
}

export function summarizeStatuses(words, statuses) {
  let familiar = 0;
  let unfamiliar = 0;
  const map = isRecord(statuses) ? statuses : {};
  for (const word of words) {
    if (map[word.id] === "familiar") familiar++;
    else if (map[word.id] === "unfamiliar") unfamiliar++;
  }
  return {familiar, unfamiliar, total: words.length};
}

const SVG_NS = "http://www.w3.org/2000/svg";
function makeIcon(paths) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}
const speakerIcon = () => makeIcon(["M11 5L6 9H2v6h4l5 4V5z", "M15.5 8.5a5 5 0 0 1 0 7"]);

const el = name => document.getElementById("study-" + name);
let generation = 0;
let activeCleanup = null;

export function closeStudy() {
  generation++;
  stopSpeech();
  activeCleanup?.();
  activeCleanup = null;
}

export async function openStudy({words, title, cursorId, aliases, settings, storage, revision, loadData, onEnter, onExit, onHome, catalog, states, senseIds, startId, closeLabel = "返回單元"}) {
  if (!words.length) return;
  closeStudy();
  const token = ++generation;
  const screen = el("screen");
  const unit = cursorId ?? words[0].unitId;
  const catalogByWord = new Map((catalog?.words ?? []).map(w => [w.wordId, w]));
  const senseFilter = senseIds?.length ? new Set(senseIds) : null;
  let speechToken = 0;

  const setSaveWarning = message => {
    if (generation !== token) return;
    el("save").textContent = message;
    el("save").hidden = !message;
  };
  const setAudioWarning = message => {
    if (generation !== token) return;
    el("audio").textContent = message;
    el("audio").hidden = !message;
  };
  const clearPlaying = () => {
    for (const btn of screen.querySelectorAll(".learn-audio-btn.is-playing")) btn.classList.remove("is-playing");
  };
  const haltSpeech = () => {
    speechToken++;
    stopSpeech();
    clearPlaying();
    setAudioWarning("");
  };

  setSaveWarning("");
  setAudioWarning("");

  const saved = await storage.readCursor(unit).catch(() => {
    setSaveWarning("無法存取學習進度，請檢查儲存空間或重新開啟。");
    return null;
  });
  if (generation !== token) return;

  const {cards, index: initialIndex} = session(words, {id: startId ?? saved?.id});
  let index = initialIndex;
  let hideMeaning = saved?.hidden === true;
  let autoSpeech = saved?.auto !== false;
  let revealed = false;
  let content = null;
  let questions = [];
  let usingCatalogSenses = false;

  el("title").textContent = title;
  el("close").setAttribute("aria-label", closeLabel);
  const syncToggles = () => {
    el("hide-toggle").setAttribute("aria-pressed", String(hideMeaning));
    el("auto").setAttribute("aria-pressed", String(autoSpeech));
  };
  syncToggles();

  function save() {
    storage.saveCursor(revision, unit, {
      id: cards[index].id,
      hidden: hideMeaning,
      auto: autoSpeech,
    }).catch(() => setSaveWarning("無法存取學習進度，請檢查儲存空間或重新開啟。"));
  }

  async function speak(text, button) {
    const currentSpeech = ++speechToken;
    clearPlaying();
    setAudioWarning("");
    if (button) button.classList.add("is-playing");
    await readEnglish(text, false, message => {
      if (generation === token && speechToken === currentSpeech) setAudioWarning(message);
    });
    if (generation === token && speechToken === currentSpeech && button) {
      button.classList.remove("is-playing");
    }
  }

  function updateChineseVisibility() {
    const masked = hideMeaning && !revealed;
    if (usingCatalogSenses) {
      el("meaning-content").hidden = false;
      for (const node of el("senses").querySelectorAll(".learn-sense-meaning")) {
        node.hidden = masked;
      }
      for (const node of el("senses").querySelectorAll(".learn-example-zh")) {
        if (masked) {
          node.textContent = "顯示中文釋義後查看翻譯";
          node.classList.add("is-masked");
        } else {
          node.textContent = node.dataset.translation ?? "";
          node.classList.remove("is-masked");
        }
      }
    } else {
      el("meaning-content").hidden = masked;
    }
    el("reveal-btn").hidden = !masked;
    for (const node of el("ext-collocations-list").querySelectorAll(".learn-ext-sub")) {
      node.hidden = masked;
    }
    for (const node of el("ext-derivatives-list").querySelectorAll(".learn-ext-sub")) {
      node.hidden = masked;
    }
    for (const node of el("ext-confusables-list").querySelectorAll(".learn-ext-sub")) {
      node.hidden = masked;
    }
    if (el("ext-relatives-list")) {
      for (const node of el("ext-relatives-list").querySelectorAll(".learn-ext-sub")) {
        node.hidden = masked;
      }
    }
    if (el("ext-tip-text")) {
      el("ext-tip-text").hidden = masked;
    }
    for (const node of el("examples").querySelectorAll(".learn-example-zh")) {
      if (masked) {
        node.textContent = "顯示中文釋義後查看翻譯";
        node.classList.add("is-masked");
      } else {
        node.textContent = node.dataset.translation ?? "";
        node.classList.remove("is-masked");
      }
    }
  }

  function renderExampleRow(row, word, forms) {
    const item = document.createElement("li");
    item.className = "learn-example-item";

    const head = document.createElement("div");
    head.className = "learn-example-head";

    const en = document.createElement("p");
    en.className = "learn-example-en";
    en.lang = "en";
    for (const seg of highlightTargetSegments(row.sentence, word.english, forms)) {
      if (seg.highlight) {
        const mark = document.createElement("mark");
        mark.className = "learn-highlight";
        mark.textContent = seg.text;
        en.append(mark);
      } else {
        en.append(document.createTextNode(seg.text));
      }
    }

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "learn-audio-btn learn-audio-btn-sm";
    btn.setAttribute("aria-label", "朗讀例句");
    btn.append(speakerIcon(), document.createTextNode("朗讀"));
    btn.onclick = () => speak(row.sentence, btn);

    head.append(en, btn);
    item.append(head);

    if (hasText(row.translation)) {
      const zh = document.createElement("p");
      zh.className = "learn-example-zh";
      zh.lang = "zh-Hant";
      zh.dataset.translation = row.translation.trim();
      zh.textContent = row.translation.trim();
      item.append(zh);
    }
    if (row.reviewed === false) {
      const tag = document.createElement("span");
      tag.className = "badge badge-neutral learn-example-unreviewed";
      tag.textContent = "例句未核對";
      item.append(tag);
    }
    return item;
  }

  function renderEnrichment() {
    const word = cards[index];
    const forms = word.verbForms ?? settings[word.id]?.supplementalVerbForms;
    const kk = word.kk || resolveEntry(word, aliases, content)?.kk;
    el("kk").textContent = typeof kk === "string" ? kk : "";
    el("kk").hidden = !el("kk").textContent;

    const catalogWord = catalogByWord.get(word.id);
    const boundKeys = new Set();
    if (catalogWord?.kind === "word") {
      for (const sense of catalogWord.senses) {
        for (const ex of sense.examples ?? []) {
          if (hasText(ex?.sentence)) boundKeys.add(ex.sentence.trim().toLowerCase());
        }
      }
    }

    const allExamples = examplesFor(word, aliases, content, questions);
    const examples = boundKeys.size ? [] : allExamples;
    const list = el("examples");
    list.replaceChildren();
    el("examples-section").hidden = examples.length === 0;
    const exHeader = el("examples-section")?.querySelector(".group-header");
    if (exHeader) exHeader.textContent = "例句";

    for (const row of examples) {
      list.append(renderExampleRow(row, word, forms));
    }

    const ext = extensionsFor(word, aliases, content);
    el("ipa").textContent = ext.ipa;
    el("ipa").hidden = !ext.ipa;

    el("extensions").hidden = !ext.hasExtensions;
    if (ext.hasExtensions) {
      el("ext-en-def").hidden = !ext.englishDefinition;
      el("ext-en-def-text").textContent = ext.englishDefinition;

      el("ext-derivatives").hidden = ext.derivatives.length === 0;
      el("ext-derivatives-list").replaceChildren(...ext.derivatives.map(entry => {
        const li = document.createElement("li");
        li.className = "learn-ext-item";
        const term = document.createElement("span");
        term.className = "learn-ext-term";
        term.lang = "en";
        term.textContent = entry.word;
        li.append(term);
        const subParts = [entry.partOfSpeech, entry.meaning].filter(Boolean);
        if (subParts.length) {
          const sub = document.createElement("span");
          sub.className = "learn-ext-sub";
          sub.textContent = subParts.join(" · ");
          li.append(sub);
        }
        return li;
      }));

      el("ext-collocations").hidden = ext.collocations.length === 0;
      el("ext-collocations-list").replaceChildren(...ext.collocations.map(entry => {
        const li = document.createElement("li");
        li.className = "learn-ext-item";
        const term = document.createElement("span");
        term.className = "learn-ext-term";
        term.lang = "en";
        term.textContent = entry.phrase;
        li.append(term);
        if (entry.meaning) {
          const sub = document.createElement("span");
          sub.className = "learn-ext-sub";
          sub.textContent = entry.meaning;
          li.append(sub);
        }
        return li;
      }));

      const hasRelatives = ext.synonyms.length > 0 || ext.antonyms.length > 0;
      el("ext-relatives").hidden = !hasRelatives;
      const relList = el("ext-relatives-list");
      relList.replaceChildren();
      if (ext.synonyms.length) {
        const group = document.createElement("div");
        group.className = "learn-rel-group";
        const tag = document.createElement("span");
        tag.className = "learn-rel-tag is-syn";
        tag.textContent = "同義";
        group.append(tag);
        for (const entry of ext.synonyms) {
          const chip = document.createElement("span");
          chip.className = "learn-ext-sub";
          chip.lang = "en";
          chip.textContent = entry.meaning ? `${entry.word}（${entry.meaning}）` : entry.word;
          group.append(chip);
        }
        relList.append(group);
      }
      if (ext.antonyms.length) {
        const group = document.createElement("div");
        group.className = "learn-rel-group";
        const tag = document.createElement("span");
        tag.className = "learn-rel-tag is-ant";
        tag.textContent = "反義";
        group.append(tag);
        for (const entry of ext.antonyms) {
          const chip = document.createElement("span");
          chip.className = "learn-ext-sub";
          chip.lang = "en";
          chip.textContent = entry.meaning ? `${entry.word}（${entry.meaning}）` : entry.word;
          group.append(chip);
        }
        relList.append(group);
      }

      el("ext-confusables").hidden = ext.confusables.length === 0;
      el("ext-confusables-list").replaceChildren(...ext.confusables.map(entry => {
        const li = document.createElement("li");
        li.className = "learn-ext-item";
        const term = document.createElement("span");
        term.className = "learn-ext-term";
        term.lang = "en";
        term.textContent = entry.word;
        li.append(term);
        const subParts = [entry.partOfSpeech, entry.meaning, entry.note].filter(Boolean);
        if (subParts.length) {
          const sub = document.createElement("span");
          sub.className = "learn-ext-sub";
          sub.textContent = subParts.join(" · ");
          li.append(sub);
        }
        return li;
      }));

      el("ext-tip").hidden = !ext.memoryTip;
      el("ext-tip-text").textContent = ext.memoryTip;
    }

    updateChineseVisibility();
  }

  function render({speakIfAuto = true, persist = true} = {}) {
    haltSpeech();
    revealed = false;
    const word = cards[index];

    el("counter").textContent = `${numberFormat.format(index + 1)} / ${numberFormat.format(cards.length)}`;
    const scrubber = el("progress");
    const maxIndex = Math.max(1, cards.length);
    scrubber.min = "1";
    scrubber.max = String(maxIndex);
    scrubber.value = String(index + 1);
    scrubber.disabled = cards.length <= 1;
    scrubber.setAttribute("aria-valuetext", `第 ${numberFormat.format(index + 1)} 個，共 ${numberFormat.format(cards.length)} 個單字`);
    const pct = cards.length > 1 ? (index / (cards.length - 1)) * 100 : 100;
    scrubber.style.setProperty("--study-progress", `${pct}%`);
    const endActions = el("end-actions");
    if (endActions) endActions.hidden = index !== cards.length - 1;

    el("pos").textContent = word.partOfSpeech ?? "未標示";
    el("word").textContent = word.english;
    const forms = word.verbForms ?? settings[word.id]?.supplementalVerbForms;
    if (forms) {
      el("forms").textContent = `${forms.base} / ${forms.past} / ${forms.pastParticiple}`;
      el("forms").hidden = false;
    } else {
      el("forms").textContent = "";
      el("forms").hidden = true;
    }

    el("meaning").textContent = word.chineseMeanings.join("；");
    const sensesEl = el("senses");
    const summaryEl = el("sense-summary");
    const catalogWord = catalogByWord.get(word.id);
    if (catalogWord?.kind === "word" && catalogWord.senses.length) {
      usingCatalogSenses = true;
      const view = senseView(catalogWord, states ?? new Map());
      const uniquePos = [...new Set(view.senses.map(s => s.pos).filter(Boolean))];
      if (uniquePos.length) el("pos").textContent = uniquePos.join(" · ");
      if (summaryEl) {
        if (view.isPolysemous) {
          summaryEl.textContent = `已掌握 ${view.mastered}／${view.total} 義`;
          summaryEl.hidden = false;
        } else {
          summaryEl.textContent = "";
          summaryEl.hidden = true;
        }
      }
      const rawById = new Map(catalogWord.senses.map(s => [s.senseId, s]));
      const filtered = senseFilter
        ? view.senses.filter(s => senseFilter.has(s.senseId))
        : view.senses;
      const list = filtered.length ? filtered : view.senses;
      // Hide merged whole-word meaning whenever sense items are shown so filtered single-sense study never leaks other senses.
      el("meaning").hidden = true;
      sensesEl.classList.toggle("is-polysemous", view.isPolysemous);
      sensesEl.replaceChildren(...list.map(sense => {
        const li = document.createElement("li");
        li.className = "learn-sense-item";
        const head = document.createElement("div");
        head.className = "learn-sense-head";
        if (view.isPolysemous) {
          const num = document.createElement("span");
          num.className = "learn-sense-num";
          num.textContent = String(sense.index);
          head.append(num);
        }
        const pos = document.createElement("span");
        pos.className = "learn-sense-pos";
        pos.textContent = sense.pos;
        const text = document.createElement("span");
        text.className = "learn-sense-meaning";
        text.textContent = sense.meaningZh;
        const badge = document.createElement("span");
        if (!sense.tested) {
          badge.className = "badge badge-neutral learn-sense-lv";
          badge.textContent = "尚未測驗";
        } else {
          const lv = Math.max(0, Math.min(3, sense.level));
          badge.className = `badge badge-lv${lv} learn-sense-lv`;
          badge.textContent = SENSE_MASTERY_LABELS[lv];
        }
        head.append(pos, text, badge);
        if (sense === list[0]) head.append(levelHelp());
        li.append(head);
        const rawSense = rawById.get(sense.senseId);
        if (rawSense?.examples?.length) {
          const exList = document.createElement("ul");
          exList.className = "learn-sense-examples";
          exList.setAttribute("role", "list");
          for (const ex of rawSense.examples) {
            if (hasText(ex?.sentence)) exList.append(renderExampleRow(ex, word, forms));
          }
          if (exList.childElementCount) li.append(exList);
        }
        return li;
      }));
      sensesEl.hidden = false;
    } else {
      usingCatalogSenses = false;
      sensesEl.classList.remove("is-polysemous");
      if (summaryEl) {
        summaryEl.textContent = "";
        summaryEl.hidden = true;
      }
      el("meaning").hidden = false;
      if (word.senses?.length > 1) {
        sensesEl.replaceChildren(...word.senses.map(sense => {
          const li = document.createElement("li");
          li.className = "learn-sense-item";
          const head = document.createElement("div");
          head.className = "learn-sense-head";
          const pos = document.createElement("span");
          pos.className = "learn-sense-pos";
          pos.textContent = sense.partOfSpeech;
          const text = document.createElement("span");
          text.textContent = sense.meaning;
          head.append(pos, text);
          li.append(head);
          return li;
        }));
        sensesEl.hidden = false;
      } else {
        sensesEl.replaceChildren();
        sensesEl.hidden = true;
      }
    }

    renderEnrichment();
    if (persist) save();
    if (speakIfAuto && autoSpeech) speak(word.english, el("speak"));
  }

  function step(delta) {
    const next = index + delta;
    if (next < 0 || next >= cards.length) return;
    index = next;
    render();
  }

  const scrubber = el("progress");
  const readScrubberIndex = () => {
    const raw = Number(scrubber.value);
    if (!Number.isFinite(raw)) return index;
    return Math.max(0, Math.min(cards.length - 1, Math.round(raw) - 1));
  };
  let scrubSession = null;
  const commitScrub = () => {
    const next = readScrubberIndex();
    const moved = next !== (scrubSession ? scrubSession.startIndex : index);
    if (next !== index) {
      index = next;
      render({speakIfAuto: false, persist: false});
    }
    if (!moved) return;
    save();
    if (autoSpeech) speak(cards[index].english, el("speak"));
  };
  const onScrubStart = () => {
    if (scrubber.disabled) return;
    if (scrubSession && !scrubSession.committed && !scrubSession.cancelled) return;
    scrubSession = {startIndex: index, cancelled: false, committed: false};
  };
  const onScrubInput = () => {
    if (scrubSession && (scrubSession.committed || scrubSession.cancelled)) scrubSession = null;
    const next = readScrubberIndex();
    if (next === index) return;
    index = next;
    render({speakIfAuto: false, persist: false});
  };
  const onScrubRelease = () => {
    if (!scrubSession || scrubSession.committed || scrubSession.cancelled) return;
    scrubSession.committed = true;
    commitScrub();
  };
  const onScrubCancel = () => {
    if (!scrubSession || scrubSession.committed) return;
    scrubSession.cancelled = true;
  };
  const onScrubChange = () => {
    if (scrubSession) {
      if (scrubSession.cancelled || scrubSession.committed) {
        if (readScrubberIndex() === index) {
          scrubSession = null;
          return;
        }
        scrubSession = null;
      } else {
        const next = readScrubberIndex();
        if (next !== index) {
          index = next;
          render({speakIfAuto: false, persist: false});
        }
        return;
      }
    }
    const next = readScrubberIndex();
    if (next !== index) {
      index = next;
      render({speakIfAuto: true, persist: true});
      return;
    }
    save();
    if (autoSpeech) speak(cards[index].english, el("speak"));
  };
  scrubber.addEventListener("pointerdown", onScrubStart);
  scrubber.addEventListener("touchstart", onScrubStart, {passive: true});
  scrubber.addEventListener("input", onScrubInput);
  scrubber.addEventListener("change", onScrubChange);
  window.addEventListener("pointerup", onScrubRelease);
  window.addEventListener("touchend", onScrubRelease, {passive: true});
  window.addEventListener("pointercancel", onScrubCancel);
  window.addEventListener("touchcancel", onScrubCancel, {passive: true});

  if (el("restart")) {
    el("restart").onclick = () => {
      index = 0;
      window.scrollTo(0, 0);
      render({speakIfAuto: true});
    };
  }
  if (el("home")) {
    el("home").onclick = () => {
      closeStudy();
      (onHome ?? onExit)?.();
    };
  }

  el("speak").onclick = () => speak(cards[index].english, el("speak"));
  el("reveal-btn").onclick = () => {
    revealed = true;
    updateChineseVisibility();
  };
  el("hide-toggle").onclick = () => {
    hideMeaning = !hideMeaning;
    revealed = false;
    syncToggles();
    updateChineseVisibility();
    save();
  };
  el("auto").onclick = () => {
    autoSpeech = !autoSpeech;
    syncToggles();
    if (autoSpeech) speak(cards[index].english, el("speak"));
    else haltSpeech();
    save();
  };
  el("close").onclick = () => {
    closeStudy();
    onExit?.();
  };

  let touchStart = null;
  const onTouchStart = event => {
    if (screen.hidden || document.querySelector("dialog[open]") || event.touches.length !== 1 || event.target?.closest("button, a, input, select, textarea")) {
      touchStart = null;
      return;
    }
    const touch = event.touches[0];
    touchStart = {x: touch.clientX, y: touch.clientY, time: Date.now()};
  };
  const onTouchEnd = event => {
    if (!touchStart || screen.hidden || event.changedTouches.length !== 1) {
      touchStart = null;
      return;
    }
    const touch = event.changedTouches[0];
    const dx = touch.clientX - touchStart.x;
    const dy = touch.clientY - touchStart.y;
    const elapsed = Date.now() - touchStart.time;
    touchStart = null;
    if (elapsed < 700 && Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.3) {
      step(dx < 0 ? 1 : -1);
    }
  };
  const onTouchCancel = () => { touchStart = null; };
  const onKeyDown = event => {
    if (screen.hidden || document.querySelector("dialog[open]")) return;
    const tag = event.target?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      step(-1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      step(1);
    } else if ((event.key === " " || event.key === "Enter") && tag !== "BUTTON" && !el("reveal-btn").hidden) {
      event.preventDefault();
      revealed = true;
      updateChineseVisibility();
    } else if (event.key === "Escape") {
      event.preventDefault();
      closeStudy();
      onExit?.();
    }
  };

  document.addEventListener("touchstart", onTouchStart, {passive: true});
  document.addEventListener("touchend", onTouchEnd, {passive: true});
  document.addEventListener("touchcancel", onTouchCancel, {passive: true});
  document.addEventListener("keydown", onKeyDown);
  activeCleanup = () => {
    clearPlaying();
    scrubber.removeEventListener("pointerdown", onScrubStart);
    scrubber.removeEventListener("touchstart", onScrubStart);
    scrubber.removeEventListener("input", onScrubInput);
    scrubber.removeEventListener("change", onScrubChange);
    window.removeEventListener("pointerup", onScrubRelease);
    window.removeEventListener("touchend", onScrubRelease);
    window.removeEventListener("pointercancel", onScrubCancel);
    window.removeEventListener("touchcancel", onScrubCancel);
    if (el("restart")) el("restart").onclick = null;
    if (el("home")) el("home").onclick = null;
    document.removeEventListener("touchstart", onTouchStart);
    document.removeEventListener("touchend", onTouchEnd);
    document.removeEventListener("touchcancel", onTouchCancel);
    document.removeEventListener("keydown", onKeyDown);
  };

  onEnter?.();
  window.scrollTo(0, 0);
  render();
  el("title").focus({preventScroll: true});

  const [extra, advanced] = await Promise.all(["study-content", "advanced-examples"]
    .map(name => loadData("./data/" + name + ".json").catch(() => null)));
  if (generation !== token || screen.hidden) return;
  content = extra;
  questions = Array.isArray(advanced?.questions) ? advanced.questions : [];
  renderEnrichment();
}

globalThis.addEventListener?.("pagehide", stopSpeech);
