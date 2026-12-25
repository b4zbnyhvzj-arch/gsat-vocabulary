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

let unlocked = false;

export function unlockSpeech() {
  if (!auto?.checked || !globalThis.speechSynthesis || !globalThis.SpeechSynthesisUtterance) return;
  try {
    if (speechSynthesis.paused) speechSynthesis.resume();
    if (!unlocked) {
      const primer = new SpeechSynthesisUtterance("");
      primer.lang = "en-US";
      primer.volume = 0;
      speechSynthesis.speak(primer);
      unlocked = true;
    }
  } catch {}
}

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
    let player, retry, finished=false;
    const done=ok=>{
      if (finished) return;
      finished=true;
      clearTimeout(timer);
      clearTimeout(retry);
      abort=null;
      if (!ok) { try { globalThis.speechSynthesis?.cancel(); } catch {} }
      resolve(ok);
    };
    const timer=setTimeout(()=>done(false),rate ? Math.max(10000, word.length * 180 / rate) : 7500);
    abort=()=>done(false);
    const deadline=Date.now()+400;
    function start() {
      if (finished) return;
      try {
        if (!globalThis.speechSynthesis || !globalThis.SpeechSynthesisUtterance) return done(false);
        const voices = speechSynthesis.getVoices();
        const voice = pickEnglishVoice(voices);
        if (speechSynthesis.paused) speechSynthesis.resume();
        if (!rate && !voice && voices.length === 0 && Date.now() < deadline) {
          retry=setTimeout(start,80);
          return;
        }
        player=new SpeechSynthesisUtterance(word);
        player.lang=voice?.lang || "en-US";
        player.rate=rate ?? 1;
        if (voice) player.voice=voice;
        player.onend=()=>done(true);
        player.onerror=()=>done(false);
        speechSynthesis.speak(player);
      } catch {done(false);}
    }
    start();
  });
}
try { globalThis.speechSynthesis?.getVoices(); } catch {}
export async function play(text, advance, force=false) {
  stopSpeech();
  last=[text,advance];
  const current=generation;
  if (force || auto.checked) {
    const ok=await speak(text);
    if (current!==generation) return;
    if (!ok) status.textContent="無法播放，請確認裝置已安裝美式英文語音。";
  }
  if (advance) {
    // Give the browser time to show answer feedback even when muted.
    await new Promise(resolve => setTimeout(resolve, 400));
    if (generation===current) advance();
  }
}
