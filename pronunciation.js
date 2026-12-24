const clips = new Set(["salmon","tuna","undergraduate","framework","notify","transparent","novelty","outsider","wrongdoing","contagious","notified","decay","decayed","tick"]);
const auto = document.querySelector("#auto-speech");
const rate = document.querySelector("#speech-rate");
const replay = document.querySelector("#replay");
const status = document.querySelector("#speech-status");
let generation=0, abort, last;
try {
  auto.checked=localStorage.getItem("gsat:auto")!=="false";
  rate.value=localStorage.getItem("gsat:speed")||"1";
} catch {}
for (const control of [auto,rate]) control.onchange=()=>{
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

function speak(word, clip) {
  return new Promise(resolve=>{
    let player, finished=false;
    const done=ok=>{
      if (finished) return;
      finished=true;
      clearTimeout(timer);
      abort=null;
      if (player && clip) player.pause();
      if (!clip && !ok) globalThis.speechSynthesis?.cancel();
      resolve(ok);
    };
    const timer=setTimeout(()=>done(false),clip?4500:7500);
    abort=()=>done(false);
    try {
      if (clip) {
        player=new Audio("./speech/"+word.toLowerCase()+".wav");
        player.playbackRate=Number(rate.value);
      } else {
        player=new SpeechSynthesisUtterance(word);
        player.lang="en-US";
        player.rate=Number(rate.value);
        const voice=speechSynthesis.getVoices().find(v=>v.localService && /^en[-_]US$/i.test(v.lang));
        if (!voice) return done(false);
        player.voice=voice;
      }
      player.onended=player.onend=()=>done(true);
      player.onerror=()=>done(false);
      if (clip) player.play().catch(()=>done(false));
      else speechSynthesis.speak(player);
    } catch {done(false);}
  });
}
globalThis.speechSynthesis?.getVoices();
export async function play(text, advance, force=false) {
  stopSpeech();
  last=[text,advance];
  replay.disabled=false;
  const current=generation;
  if (force || auto.checked) {
    for (const word of text.split(/\s+\/\s+/)) {
      let ok=clips.has(word.toLowerCase()) && await speak(word,true);
      if (current!==generation) return;
      if (!ok) ok=await speak(word,false);
      if (current!==generation) return;
      if (!ok) {status.textContent="無法播放，請確認裝置已安裝美式英文語音。";break;}
    }
  }
  if (advance) {
    await new Promise(resolve=>setTimeout(resolve,400));
    if (generation===current) advance();
  }
}
replay.onclick=()=>{if(last) play(...last,true);};
