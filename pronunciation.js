const auto = document.querySelector("#auto-speech");
const rate = document.querySelector("#speech-rate");
const replay = document.querySelector("#replay");
const status = document.querySelector("#speech-status");
let generation=0, abort, last;
try {
  auto.checked=localStorage.getItem("gsat:auto")!=="false";
  rate.value=localStorage.getItem("gsat:speed")||"1";
} catch {}
const mute=document.querySelector("#quick-mute");
mute.checked=!auto.checked;
mute.onchange=()=>{
  auto.checked=!mute.checked;
  auto.onchange();
};
for (const control of [auto,rate]) control.onchange=()=>{
  mute.checked=!auto.checked;
  try {
    localStorage.setItem("gsat:auto",String(auto.checked));
    localStorage.setItem("gsat:speed",rate.value);
  } catch {}
  if (!auto.checked && control===auto && last) play(...last);
};

export function stopSpeech() {
  generation++;
  abort?.();
  replay.disabled=true;
  status.textContent="";
  last=null;
}

function speak(word) {
  return new Promise(resolve=>{
    let player, retry, finished=false;
    const done=ok=>{
      if (finished) return;
      finished=true;
      clearTimeout(timer);
      clearTimeout(retry);
      abort=null;
      if (!ok) globalThis.speechSynthesis?.cancel();
      resolve(ok);
    };
    const timer=setTimeout(()=>done(false),7500);
    abort=()=>done(false);
    const deadline=Date.now()+1200;
    function start() {
      if (finished) return;
      try {
        const voice=speechSynthesis.getVoices().find(v=>v.localService && /^en[-_]US$/i.test(v.lang));
        if (!voice && Date.now()<deadline) {
          retry=setTimeout(start,80);
          return;
        }
        if (!voice) return done(false);
        player=new SpeechSynthesisUtterance(word);
        player.lang="en-US";
        player.rate=Number(rate.value);
        player.voice=voice;
        player.onend=()=>done(true);
        player.onerror=()=>done(false);
        speechSynthesis.speak(player);
      } catch {done(false);}
    }
    start();
  });
}
globalThis.speechSynthesis?.getVoices();
export async function play(text, advance, force=false) {
  stopSpeech();
  last=[text,advance];
  replay.disabled=false;
  const current=generation;
  if (force || auto.checked) {
    const ok=await speak(text);
    if (current!==generation) return;
    if (!ok) status.textContent="無法播放，請確認裝置已安裝美式英文語音。";
  }
  if (advance) {
    // Finish scoring the current answer before rendering the next question.
    if (auto.checked || force) await new Promise(resolve=>setTimeout(resolve,400));
    else await Promise.resolve();
    if (generation===current) advance();
  }
}
replay.onclick=()=>{if(last) play(...last,true);};
