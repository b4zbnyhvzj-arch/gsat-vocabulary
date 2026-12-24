import {parseBank, validateBank} from "./bank.js";

const manifestPath = "./data/official-bank-manifest.json";
const bankPath = "./data/official-bank.json";

async function fetchResource(request, path) {
  let response;
  try {
    response = await request(path);
  } catch {
    throw new Error("無法讀取官方單字庫，請確認網路或離線快取後重試。");
  }
  if (!response.ok) throw new Error("無法讀取官方單字庫（HTTP " + response.status + "）。");
  return response;
}

export async function loadOfficialBank(request = fetch) {
  const resource = await fetchResource(request, manifestPath);
  const manifest = await resource.json().catch(() => null);
  if (manifest?.schemaVersion !== 1) throw new Error("不支援此官方單字庫清單格式。");
  if (manifest.version === null) return null;
  if (typeof manifest.version !== "string" || !/^\d+\.\d+\.\d+$/.test(manifest.version) ||
      typeof manifest.sha256 !== "string" || !/^[a-f\d]{64}$/.test(manifest.sha256) ||
      !Number.isSafeInteger(manifest.bytes) || manifest.bytes <= 0) {
    throw new Error("官方單字庫版本或檔案清單無效。");
  }
  const bytes = await (await fetchResource(request, bankPath)).arrayBuffer();
  if (bytes.byteLength !== manifest.bytes) throw new Error("官方單字庫的檔案大小不符。");
  if (!globalThis.crypto?.subtle) throw new Error("請使用 HTTPS 或 localhost 驗證官方單字庫。");
  const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    value => value.toString(16).padStart(2, "0")).join("");
  if (sha256 !== manifest.sha256) throw new Error("官方單字庫的 SHA-256 不符。");
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  return {version:manifest.version, bank:parseBank(text), bytes};
}

export function planOfficialImport(current, incoming) {
  const existingUnits = new Set(current.units.map(unit => unit.id));
  const existingWords = new Set(current.words.map(word => word.id));
  const units = incoming.units.filter(unit => !existingUnits.has(unit.id));
  const words = incoming.words.filter(word => !existingWords.has(word.id));
  const freshIds = new Set(words.map(word => word.id));
  const candidate = validateBank({
    ...current,
    units: [...current.units, ...units],
    words: [...current.words, ...words],
    quizSettings: {
      wordSettings: {...current.quizSettings.wordSettings,
        ...Object.fromEntries(Object.entries(incoming.quizSettings.wordSettings).filter(([id]) => freshIds.has(id)))},
      excludedPairs: [...current.quizSettings.excludedPairs,
        ...incoming.quizSettings.excludedPairs.filter(pair => pair.every(id => freshIds.has(id)))],
    },
  });
  return {candidate, addedUnits:units.length, addedWords:words.length,
    keptUnits:incoming.units.length-units.length, keptWords:incoming.words.length-words.length};
}
