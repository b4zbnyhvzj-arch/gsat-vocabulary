const auto = document.querySelector("#auto-speech");
const status = document.querySelector("#speech-status");
let generation=0, abort, last;
try {
  auto.checked=localStorage.getItem("gsat:auto")!=="false";
} catch {}
const mute=document.querySelector("#quick-mute");
mute.checked=!auto.checked;
mute.onchange=()=>{
  auto.checked=!mute.checked;
  auto.onchange();
};
auto.onchange=()=>{
  mute.checked=!auto.checked;
  try {
    localStorage.setItem("gsat:auto",String(auto.checked));
  } catch {}
  if (!auto.checked && last) play(...last);
};

export function stopSpeech() {
  generation++;
  abort?.();
  status.textContent="";
  last=null;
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
      if (!ok) { try { globalThis.speechSynthesis?.cancel(); } catch {} }
      resolve(ok);
    };
    let timer=setTimeout(()=>done(false),rate ? Math.max(10000, word.length * 180 / rate) : 7500);
    abort=()=>done(false);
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
        player.onstart=markStarted;
        monitor=setInterval(()=>{
          if (speechSynthesis.speaking) markStarted();
          else if (started && !speechSynthesis.pending && !speechSynthesis.paused) done(true);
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
  last = [text, null];
  const speaking = Boolean((force || auto.checked) && text);
  const promise = speaking ? speak(text) : Promise.resolve(true);
  return { text, current, speaking, promise };
}

export async function finishSpeech(handle, advance) {
  if (!handle || handle.current !== generation) return;
  last = [handle.text, advance];
  let shouldDelay = true;
  if (handle.speaking) {
    const ok = await handle.promise;
    if (handle.current !== generation) return;
    if (ok) shouldDelay = false;
    else status.textContent = "無法播放，請確認裝置已安裝美式英文語音。";
  }
  if (advance) {
    if (shouldDelay) {
      // Give the browser time to show answer feedback when muted or speech failed.
      await new Promise(resolve => setTimeout(resolve, 400));
    }
    if (generation === handle.current) advance();
  }
}

export function play(text, advance, force=false) {
  return finishSpeech(startSpeech(text, force), advance);
}
