import {readEnglish, stopSpeech} from "./pronunciation.js";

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

const hasText = value => typeof value === "string" && value.trim();
export function examplesFor(word, aliases, content, questions) {
  const id = aliases.get(word.id) ?? word.id;
  const entry = content?.schemaVersion === 1 && content.entries?.[id];
  const rows = Object.values(entry?.examples ?? {});
  const examples = rows.filter(row => hasText(row?.sentence));
  for (const q of questions) {
    if (q?.wordId !== id && q?.wordId !== word.id) continue;
    if (!hasText(q.sentence) || q.sentence.split("{{blank}}").length !== 2) continue;
    if (!hasText(q.choices?.[0])) continue;
    const sentence = q.sentence.replace("{{blank}}", () => q.choices[0]);
    if (!examples.some(row => row.sentence === sentence)) examples.push({...q, sentence});
  }
  return examples;
}

const el = name => document.getElementById("study-" + name);
let generation = 0;

export async function openStudy({words, title, aliases, settings, storage, revision, loadData}) {
  if (!words.length) return;
  const token = ++generation;
  const dialog = document.getElementById("study");
  const unit = words[0].unitId;
  const warn = () => {
    if (generation === token) el("save").textContent = "無法存取學習進度，請檢查儲存空間或重新開啟。";
  };
  el("save").textContent = "";
  const saved = await storage.readCursor(unit).catch(warn);
  if (generation !== token) return;
  let {cards, index} = session(words, saved);
  let hidden = saved?.hidden === true;
  let content, questions = [];
  el("title").textContent = title;
  el("random").checked = !!saved?.random;
  el("auto").checked = saved?.auto === true;
  el("slow").checked = saved?.slow === true;

  function save() {
    const random = el("random").checked;
    storage.saveCursor(revision, unit, {
      id: cards[index].id, random, order: random ? cards.map(w => w.id) : undefined,
      hidden, auto: el("auto").checked, slow: el("slow").checked
    }).catch(warn);
  }
  function speak(text) {
    readEnglish(text, el("slow").checked, message => el("audio").textContent = message);
  }
  function showChinese() {
    el("meaning").hidden = hidden;
    el("reveal").textContent = hidden ? "顯示中文" : "隱藏中文";
    el("reveal").setAttribute("aria-expanded", String(!hidden));
    for (const node of el("examples").querySelectorAll("[lang=zh-Hant]")) node.hidden = hidden;
  }
  function renderExamples() {
    const container = el("examples");
    container.replaceChildren();
    for (const row of examplesFor(cards[index], aliases, content, questions)) {
      const article = document.createElement("article");
      const sentence = document.createElement("p");
      sentence.lang = "en";
      sentence.textContent = row.sentence;
      article.append(sentence);
      if (hasText(row.translation)) {
        const translation = document.createElement("p");
        translation.lang = "zh-Hant";
        translation.textContent = row.translation;
        article.append(translation);
      }
      const button = document.createElement("button");
      button.className = "toolbar-action";
      button.textContent = "朗讀例句";
      button.onclick = () => speak(row.sentence);
      article.append(button);
      container.append(article);
    }
    showChinese();
  }
  function render() {
    stopSpeech();
    el("audio").textContent = "";
    const word = cards[index];
    el("position").textContent = (index + 1) + " / " + cards.length + " · " + word.partOfSpeech;
    el("progress").max = cards.length;
    el("progress").value = index + 1;
    el("word").textContent = word.english;
    const forms = word.verbForms ?? settings[word.id]?.supplementalVerbForms;
    el("forms").textContent = forms ? [forms.base, forms.past, forms.pastParticiple].join(" → ") : "";
    const lines = word.senses?.map(s => s.partOfSpeech + " " + s.meaning) ?? [];
    const rest = word.chineseMeanings.filter(m => !word.senses?.some(s => s.meaning === m));
    if (rest.length) lines.push(rest.join("、"));
    el("meaning").replaceChildren(...lines.map(line => {
      const p = document.createElement("p");
      p.textContent = line;
      return p;
    }));
    el("prev").disabled = index === 0;
    el("next").disabled = index === cards.length - 1;
    renderExamples();
    dialog.scrollTop = 0;
    save();
    if (el("auto").checked) speak(word.english);
  }
  el("prev").onclick = () => { if (index > 0) { index--; render(); } };
  el("next").onclick = () => { if (index + 1 < cards.length) { index++; render(); } };
  el("random").onchange = () => {
    ({cards, index} = session(words, el("random").checked ? "shuffle" : null));
    render();
  };
  el("reveal").onclick = () => { hidden = !hidden; showChinese(); save(); };
  el("slow").onchange = save;
  el("auto").onchange = () => {
    if (el("auto").checked) speak(cards[index].english);
    else stopSpeech();
    save();
  };
  el("speak").onclick = () => speak(cards[index].english);
  el("close").onclick = () => dialog.close();
  dialog.onclose = () => { generation++; stopSpeech(); };
  dialog.showModal();
  render();
  const [extra, advanced] = await Promise.all(["study-content", "advanced-examples"]
    .map(name => loadData("./data/" + name + ".json").catch(() => null)));
  if (generation !== token || !dialog.open) return;
  content = extra;
  questions = Array.isArray(advanced?.questions) ? advanced.questions : [];
  renderExamples();
}

globalThis.addEventListener?.("pagehide", stopSpeech);
