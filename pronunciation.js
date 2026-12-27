const auto = document.querySelector("#auto-speech");
const status = document.querySelector("#speech-status");
let generation=0, active;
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
    if (!autoEnabled) active?.abort("muted");
  };
}

export function stopSpeech() {
  generation++;
  active?.abort();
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

// Voice objects can be recreated between calls to getVoices(). Keep failures
// in memory only, and never replace a local voice with a network service.
// Failed voices gave no sign of sound. Stalled voices were heard but never
// reported their end, so they stay better than an effect.
const failedVoices = new Set();
const stalledVoices = new Set();
const voiceId = v => v.voiceURI || v.name || v.lang;
// WebKit marks every Apple voice as default and lists these effects right after
// Samantha. Fred, Junior, Kathy and Ralph share the prefix but speak normally.
const isNovelty = v => /^com\.apple\.speech\.synthesis\.voice\.(Albert|BadNews|Bahh|Bells|Boing|Bubbles|Cellos|Deranged|GoodNews|Hysterical|Organ|Princess|Trinoids|Whisper|Zarvox)$/i.test(v.voiceURI ?? "");
function quizVoice(voices) {
  const us = voices.filter(v => v.localService && /^en[-_]US$/i.test(v.lang));
  if (!us.length) return pickEnglishVoice(voices);
  let usable = us.filter(v => !failedVoices.has(voiceId(v)));
  if (!usable.length) {
    // No permanently blacklisted voices after a transient OS-wide interruption.
    failedVoices.clear();
    usable = us;
  }
  const spoken = usable.filter(v => !isNovelty(v));
  const pool = spoken.length ? spoken : usable;
  let candidates = pool.filter(v => !stalledVoices.has(voiceId(v)));
  if (!candidates.length) {
    stalledVoices.clear();
    candidates = pool;
  }
  return candidates.find(v => v.default) || candidates[0];
}

// Longest wait for an end event, counted from the first word boundary, which
// WebKit fires when sound starts. Reaching it cancels speech, so it is only
// shortened for Samantha reading one lowercase word: at least 1.28 times the
// full length, trailing silence included, of every such word in the bank.
// Abbreviations, phrases and unmeasured voices keep the long wait.
const isSamantha = v => /^com\.apple\.voice\.(super-)?compact\.en-US\.Samantha$/.test(v?.voiceURI ?? "");
const longLimit = word => Math.max(1800, word.length * 150 + 600);
export const speechLimit = (word, voice) =>
  isSamantha(voice) && /^[a-z]+$/.test(word) ? 800 + word.length * 70 : longLimit(word);

// WebKit reports speech to one document per page: the last one that created its
// speechSynthesis. When another frame takes that over, words here are still heard
// but start, boundary and end never arrive, speaking stays true and the voice list
// stays empty. Removing that frame does not help. A new frame of our own does.
let eventless = false;
let realm = globalThis, realmFrame = null, realmTried = false;
const heardEvent = () => { eventless=false; realmTried=false; };

// Call inside a tap: iOS lets a new document speak only after a gesture. It runs
// only after a word already had its whole normal wait, so it never cuts speech.
// If the new frame gets no events either, every word keeps the normal wait: the
// engine cannot queue behind a word whose end is lost, and cancelling could cut it.
function replaceRealm() {
  if (!eventless || realmTried) return;
  realmTried=true;
  let frame;
  try {
    realm.speechSynthesis.cancel();
    frame=document.createElement("iframe");
    frame.hidden=true;
    frame.tabIndex=-1;
    frame.setAttribute("aria-hidden","true");
    document.body.append(frame);
    const next=frame.contentWindow;
    if (!next.speechSynthesis || !next.SpeechSynthesisUtterance) throw Error("No speech");
    realmFrame?.remove();
    realmFrame=frame;
    realm=next;
    eventless=false;
    // The lost events were not the voice's fault.
    failedVoices.clear();
  } catch { frame?.remove?.(); }
}

// The page has already been allowed to speak. Go back to it when the new frame
// is refused, or stays silent, which is how iOS ignores a word without a gesture.
function leaveRealm() {
  try { realm.speechSynthesis.cancel(); } catch {}
  realm=globalThis;
  realmFrame.remove();
  realmFrame=null;
  realmTried=true;
}

function speak(word, rate, timing) {
  return new Promise(resolve=>{
    let monitor, retryTimer, started=false, finished=false, retried=false;
    let retriesAllowed=true, attempt=0;
    const requested=Date.now();
    let idleDeadline=requested+1200;
    const cancel=()=>{ try { realm.speechSynthesis?.cancel(); } catch {} };
    const done=(ok, reason = ok === true ? "end" : "error")=>{
      if (finished) return;
      finished=true;
      clearTimeout(timer);
      clearTimeout(retryTimer);
      clearInterval(monitor);
      active=null;
      if (timing) {
        timing.end = performance.now();
        timing.reason = reason;
      }
      if (ok === true && reason !== "timeout") heardEvent();
      if (ok !== true) cancel();
      resolve(ok);
    };
    let timer=setTimeout(()=>done(false),rate ? Math.max(10000, word.length * 180 / rate) : 7500);
    // Retain the actual utterance and its native event handlers until settlement.
    active={abort(reason=false) {
      if (!rate || reason !== "muted") done(reason, reason || "cancel");
    }, endPromptRetries() {
      retriesAllowed=false;
      if (retryTimer != null) done("cancel");
    }};
    if (!realm.speechSynthesis || !realm.SpeechSynthesisUtterance) return done(false);

    function begin() {
      const id=++attempt;
      const current=()=>!finished && id===attempt;
      let voice, nativeStarted=false;
      function fail(error) {
        if (!current()) return;
        if (timing) timing.error=error;
        const refused=realmFrame && !nativeStarted && ["not-allowed","no-start","queue-stalled"].includes(error);
        if (refused) leaveRealm();
        // A policy denial needs another gesture. Never replay audible speech.
        if (rate || retried || !retriesAllowed || nativeStarted || (error==="not-allowed" && !refused) ||
            error==="invalid-argument" || error==="text-too-long" || document.hidden) return done(false);
        if (error==="no-start" && Date.now()>=idleDeadline) return done(false);
        retried=true;
        if (error!=="no-start") idleDeadline=Date.now()+1200;
        if (voice?.localService && ["voice-unavailable","synthesis-failed"].includes(error))
          failedVoices.add(voiceId(voice));
        // Invalidate callbacks before cancel(), which can synchronously emit errors.
        attempt++;
        clearInterval(monitor);
        clearTimeout(timer);
        started=false;
        cancel();
        timer=setTimeout(()=>done(false), Math.max(0,7500-(Date.now()-requested)));
        retryTimer=setTimeout(()=>{
          retryTimer=null;
          if (!finished && !document.hidden) begin();
          else done(false);
        },100);
      }
      try {
        if (!rate && !retried && (realm.speechSynthesis.pending || realm.speechSynthesis.speaking)) cancel();
        const voices = realm.speechSynthesis.getVoices();
        voice = rate ? pickEnglishVoice(voices) : quizVoice(voices);
        if (realm.speechSynthesis.paused) realm.speechSynthesis.resume();
        const player=new realm.SpeechSynthesisUtterance(word);
        active.player=player;
        player.lang=voice?.lang || "en-US";
        player.rate=rate ?? 1;
        if (voice) player.voice=voice;
        if (timing) Object.assign(timing, {voice:voice?.name, voices:voices.length,
          backup:realm !== globalThis, attempts:retried ? 2 : 1, started:null, sound:null, flags:[]});
        player.onend=()=>{ if (current()) done(true); };
        player.onerror=e=>fail(e?.error);
        if (!rate) {
          // Quiz speech can finish without an end event. Never infer success from idle alone.
          let observedSpeaking=false, quietTicks=0, startupTicks=0;
          // WebKit can set speaking as soon as an utterance is queued. The first
          // native start supersedes that estimate, never the other way around.
          let staleSpeaking=Boolean(realm.speechSynthesis.speaking);
          let queuedTicks=0;
          // A stuck speaking flag must not block the next question.
          const limit=ms=>{
            clearTimeout(timer);
            timer=setTimeout(()=>{
              if (!current()) return;
              if (voice?.localService) (timing.sound == null ? failedVoices : stalledVoices).add(voiceId(voice));
              if (timing.sound == null) eventless=true;
              done(true, "timeout");
              cancel();
            }, ms);
          };
          const markStarted=(native=false)=>{
            if (!current() || nativeStarted || (started && !native)) return;
            nativeStarted=native;
            started=true;
            timing.start=performance.now();
            // onstart can precede the sound by a second on a cold engine.
            if (timing.sound == null) limit(longLimit(word));
          };
          player.onboundary=()=>{
            if (!current() || timing.sound != null) return;
            timing.sound=performance.now();
            heardEvent();
            staleSpeaking=false;
            observedSpeaking=true;
            markStarted(true);
            limit(speechLimit(word, voice));
          };
          player.onstart=()=>{
            if (!current()) return;
            timing.started ??= performance.now();
            staleSpeaking=false;
            observedSpeaking ||= realm.speechSynthesis.speaking;
            markStarted(true);
          };
          const sample=()=>{
            if (!current()) return;
            const {speaking, pending, paused} = realm.speechSynthesis;
            const flag=(speaking ? "朗讀中" : "閒置") + (pending ? "＋排隊" : "") + (paused ? "＋暫停" : "");
            if (timing.flags.at(-1)?.flag !== flag && timing.flags.length < 6)
              timing.flags.push({flag, at:performance.now()});
            if (!speaking) staleSpeaking=false;
            if (speaking && !staleSpeaking) {
              observedSpeaking=true;
              quietTicks=0;
              markStarted();
            } else if (!started) {
              // Share the original idle deadline across both startup attempts.
              if (pending || paused || staleSpeaking) {
                idleDeadline=Date.now()+1200;
                startupTicks=0;
                if (++queuedTicks>=24) fail("queue-stalled");
              } else {
                queuedTicks=0;
                startupTicks++;
                if (!retried && startupTicks>=13) fail("no-start");
                else if (retried && Date.now()>=idleDeadline) fail("no-start");
              }
            } else if (paused) {
              quietTicks=0;
            } else if (!pending || (observedSpeaking && ++quietTicks >= 2)) {
              // Some engines keep pending set after speaking has gone idle.
              done(true, pending ? "pending" : "idle");
            }
          };
          monitor=setInterval(sample,50);
          realm.speechSynthesis.speak(player);
          // A short utterance can complete before the first timer is serviced.
          if (!finished && realm.speechSynthesis.speaking) sample();
          return;
        }
        realm.speechSynthesis.speak(player);
      } catch (error) {fail(error?.name==="NotAllowedError" ? "not-allowed" : error?.name);}
    }
    begin();
  });
}
export function endPromptRetries() {
  active?.endPromptRetries();
}

let replayed; // generation of the last manual replay
function refreshSpeech() {
  if (document.hidden) {
    // Only a manual replay stops here. Speech after an answer also decides when
    // the next question comes, so it has to finish on its own.
    if (active && replayed === generation) stopSpeech();
    return;
  }
  try {
    const synth=realm.speechSynthesis;
    synth?.getVoices();
    // Whatever took the events may be gone. Allow one more recovery.
    realmTried=false;
    if (active && synth?.paused) synth.resume();
  } catch {}
}
refreshSpeech();
document.addEventListener?.("visibilitychange", refreshSpeech);
globalThis.addEventListener?.("pageshow", refreshSpeech);

// tap: called synchronously from the user's answer.
export function startSpeech(text, force=false, tap=false) {
  stopSpeech();
  if (tap && (force || autoEnabled)) replaceRealm();
  const current = generation;
  const speaking = Boolean((force || autoEnabled) && text);
  const timing = {requested: performance.now(), reason: "muted"};
  const promise = speaking ? speak(text, undefined, timing) : Promise.resolve(true);
  return { text, current, speaking, promise, timing };
}

export async function finishSpeech(handle, advance) {
  if (!handle || handle.current !== generation) return;
  const feedbackAt = Date.now();
  let shouldDelay = true;
  if (handle.speaking) {
    const ok = await handle.promise;
    if (handle.current !== generation) return;
    if (ok === true) shouldDelay = false;
    else if (ok === false) status.textContent = handle.timing.error === "not-allowed"
      ? "無法播放，請點一下畫面後再試。"
      : "暫時無法播放，請稍後再試。";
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

// Call inside the tap on the replay button. It never moves on to the next question.
export function replaySpeech(text) {
  const handle = startSpeech(text, true, true);
  replayed = handle.current;
  return finishSpeech(handle, null);
}

export function play(text, advance, force=false) {
  return finishSpeech(startSpeech(text, force), advance);
}
