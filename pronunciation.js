const auto = document.querySelector("#auto-speech");
const status = document.querySelector("#speech-status");
let generation=0, abort;
let autoEnabled = true;
try {
  autoEnabled = localStorage.getItem("gsat:auto") !== "false";
} catch {}
const syncAutoButton = () => {
  auto?.setAttribute?.("aria-pressed", String(autoEnabled));
};
syncAutoButton();
if (auto) {
  auto.onclick = () => {
    autoEnabled = !autoEnabled;
    syncAutoButton();
    try {
      localStorage.setItem("gsat:auto", String(autoEnabled));
    } catch {}
    // Mute the current utterance without invalidating an in-flight answer.
    if (!autoEnabled) abort?.("muted");
  };
}

export function stopSpeech() {
  generation++;
  abort?.();
  status.textContent="";
}

export async function readEnglish(text, slow, report) {
  stopSpeech();
  const current = generation;
  report("");
  const ok = await speak(text, slow ? 0.72 : 1);
  if (generation === current && !ok) report("無法朗讀，請確認英文語音可用後再點一次。");
  return generation === current && ok;
}

function pickEnglishVoice(voices) {
  return voices.find(v => v.localService && /^en[-_]US$/i.test(v.lang))
    || voices.find(v => v.localService && /^en([-_]|$)/i.test(v.lang))
    || voices.find(v => /^en[-_]US$/i.test(v.lang))
    || voices.find(v => /^en([-_]|$)/i.test(v.lang))
    || null;
}

function speak(word, rate) {
  return new Promise(resolve=>{
    let player, monitor, started=false, finished=false;
    const done=ok=>{
      if (finished) return;
      finished=true;
      clearTimeout(timer);
      clearInterval(monitor);
      abort=null;
      if (ok !== true) { try { globalThis.speechSynthesis?.cancel(); } catch {} }
      resolve(ok);
    };
    let timer=setTimeout(()=>done(false),rate ? Math.max(10000, word.length * 180 / rate) : 7500);
    abort=(reason=false)=>{
      if (!rate || reason !== "muted") done(reason);
    };
    try {
      if (!globalThis.speechSynthesis || !globalThis.SpeechSynthesisUtterance) return done(false);
      const voices = speechSynthesis.getVoices();
      const voice = pickEnglishVoice(voices);
      if (speechSynthesis.paused) speechSynthesis.resume();
      player=new SpeechSynthesisUtterance(word);
      player.lang=voice?.lang || "en-US";
      player.rate=rate ?? 1;
      if (voice) player.voice=voice;
      player.onend=()=>done(true);
      player.onerror=()=>done(false);
      if (!rate) {
        // Quiz speech can finish without an end event. Never infer success from idle alone.
        let observedSpeaking=false, quietTicks=0, startupTicks=0;
        const markStarted=()=>{
          if (finished || started) return;
          started=true;
          clearTimeout(timer);
          // A stuck speaking flag must not block the next question.
          timer=setTimeout(()=>{
            done(true);
            try { speechSynthesis.cancel(); } catch {}
          }, Math.max(1800, word.length * 150 + 600));
        };
        player.onstart=()=>{
          observedSpeaking ||= speechSynthesis.speaking;
          markStarted();
        };
        monitor=setInterval(()=>{
          const {speaking, pending, paused} = speechSynthesis;
          if (speaking) {
            observedSpeaking=true;
            quietTicks=0;
            markStarted();
          } else if (!started) {
            // Give queued voices the full startup window.
            startupTicks = pending || paused ? 0 : startupTicks + 1;
            if (startupTicks >= 24) done(false);
          } else if (paused) {
            quietTicks=0;
          } else if (!pending || (observedSpeaking && ++quietTicks >= 2)) {
            // Some engines keep pending set after speaking has gone idle.
            done(true);
          }
        },50);
      }
      speechSynthesis.speak(player);
    } catch {done(false);}
  });
}
try { globalThis.speechSynthesis?.getVoices(); } catch {}

export function startSpeech(text, force=false) {
  stopSpeech();
  const current = generation;
  const speaking = Boolean((force || autoEnabled) && text);
  const promise = speaking ? speak(text) : Promise.resolve(true);
  return { text, current, speaking, promise };
}

export async function finishSpeech(handle, advance) {
  if (!handle || handle.current !== generation) return;
  const feedbackAt = Date.now();
  let shouldDelay = true;
  if (handle.speaking) {
    const ok = await handle.promise;
    if (handle.current !== generation) return;
    if (ok === true) shouldDelay = false;
    else if (ok === false) status.textContent = "無法播放，請確認裝置已安裝美式英文語音。";
  }
  if (advance) {
    if (shouldDelay) {
      // Give the browser time to show answer feedback when muted or speech failed.
      const remaining = 400 - Math.max(0, Date.now() - feedbackAt);
      if (remaining > 0) await new Promise(resolve => setTimeout(resolve, remaining));
    }
    if (generation === handle.current) advance();
  }
}

export function play(text, advance, force=false) {
  return finishSpeech(startSpeech(text, force), advance);
}
