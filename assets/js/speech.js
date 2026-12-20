import {defaults, validSetting} from './storage.js';
import {nonblank} from './config.js';

const messages = {
  UNSUPPORTED:'이 브라우저에서는 지원하지 않습니다.',
  INVALID:'단어와 음성 설정을 확인해 주세요.',
  CANCELLED:'음성 작업을 취소했습니다.',
  DISPOSED:'음성 제어기가 종료되었습니다.',
  BUSY:'진행 중인 음성 인식이 끝날 때까지 기다려 주세요.',
  GESTURE:'버튼을 직접 눌러 다시 시도해 주세요.',
  BLOCKED:'재생 버튼을 눌러 다시 들어 보세요.',
  TIMEOUT:'음성 응답 시간이 초과되었습니다.',
  PLAYBACK:'음성을 재생하지 못했습니다.',
  DENIED:'마이크 권한을 확인하거나 건너뛰세요.',
  MICROPHONE:'마이크를 찾거나 사용할 수 없습니다.',
  NETWORK:'음성 인식 연결을 확인해 주세요.',
  NO_SPEECH:'목소리가 들리지 않았습니다.',
  NO_MATCH:'단어를 인식하지 못했습니다.',
  RECOGNITION:'음성 인식에 실패했습니다.',
  WRONG:'다시 말해 보세요.',
  CORRECT:'정답입니다.',
  DONE:'재생을 마쳤습니다.',
  DEFERRED:'응답 후에 들을 수 있습니다.',
};

function result(code, detail, fields = {}) {
  return {code, message:messages[code], detail, ok:['DONE','CORRECT','WRONG'].includes(code),
    graded:['CORRECT','WRONG'].includes(code),
    retryable:!['DONE','CORRECT','DISPOSED','UNSUPPORTED','CANCELLED','DEFERRED'].includes(code),
    canSkip:!['DONE','CORRECT','DISPOSED','CANCELLED','DEFERRED'].includes(code), ...fields};
}

const normalized = text => text.normalize('NFKC').toLowerCase().trim()
  .replace(/^[\p{P}\s]+|[\p{P}\s]+$/gu,'');

/** Exact English comparison. Preserve interior spaces, apostrophes and hyphens. */
export function matchesWord(target, transcript) {
  return nonblank(target) && nonblank(transcript) && !!normalized(target)
    && normalized(target) === normalized(transcript);
}

function settings(input) {
  const snapshot = {...defaults,...input};
  return Object.keys(defaults).every(key => validSetting(key,snapshot[key])) ? snapshot : null;
}

const locale = lang => lang.replaceAll('_','-').toLowerCase();
const describe = ({lang,name,voiceURI,localService}) => Object.freeze({lang,name,voiceURI,localService});

/** @typedef {{text:string, count?:number}} Segment */
/** One controller owns both engines. env can be a browser window or a test adapter. */
export function createSpeech({env = globalThis, doc = env.document, synth = env.speechSynthesis,
  Utterance = env.SpeechSynthesisUtterance,
  Recognition = env.SpeechRecognition ?? env.webkitSpeechRecognition,
  timer = globalThis, now = () => performance.now(), recognitionMs = 15000, drainMs = 2000} = {}) {
  const support = Object.freeze({
    tts:typeof synth?.speak === 'function' && typeof synth?.cancel === 'function' && typeof Utterance === 'function',
    stt:typeof Recognition === 'function' && env.isSecureContext !== false,
  });
  let voices = [], options = Object.freeze([]), state = 'idle', disposed = false;
  let playJob, mic, last;
  const listeners = new Set();
  const status = () => ({state,voices:options,support});
  function publish(value = state) {
    state = value;
    for (const fn of listeners) {
      try { fn(status()); } catch (error) { console.error(error); }
    }
  }
  function refresh() {
    if (disposed || !support.tts) return;
    try {
      voices = Array.from(synth.getVoices?.() ?? []).filter(v => /^en(?:[-_]|$)/i.test(v.lang));
    } catch { voices = []; }
    const next = voices.map(describe);
    if (JSON.stringify(next) === JSON.stringify(options)) return;
    options = Object.freeze(next);
    publish();
  }
  function choose(s) {
    const same = v => locale(v.lang) === locale(s.accent);
    const saved = s.voiceURI && voices.find(v => v.voiceURI === s.voiceURI && same(v));
    return saved || voices.find(v => same(v) && v.localService) || voices.find(same)
      || voices.find(v => v.localService) || voices[0] || null;
  }

  function detach(job) {
    timer.clearTimeout(job.timer);
    if (job.utterance) {
      job.utterance.onend = job.utterance.onerror = null;
      job.utterance = null;
    }
  }
  function finish(job, code, detail) {
    if (playJob !== job) return;
    playJob = null;
    detach(job);
    if (code !== 'DONE') {
      try { synth.cancel(); } catch (error) { detail ??= error; }
    }
    job.resolve(result(code,detail,{...job.applied,completed:job.i}));
    publish(disposed ? 'disposed' : 'idle');
  }
  function wait(job, ms) {
    job.until = now() + ms;
    const gap = job.timer = timer.setTimeout(() => {
      if (playJob !== job || state !== 'waiting' || job.timer !== gap) return;
      if (job.i === job.queue.length) finish(job,'DONE');
      else speak(job);
    },ms);
    publish('waiting');
  }
  function speak(job) {
    const {text,lang} = job.queue[job.i], s = job.settings;
    try {
      const u = job.utterance = new Utterance(text);
      if(lang!=='ko-KR') u.voice = job.voice;
      u.lang = lang==='ko-KR' ? lang : job.voice?.lang || s.accent;
      u.rate = s.speed;
      const active = () => playJob === job && job.utterance === u;
      u.onend = () => {
        if (!active()) return;
        detach(job);
        job.i++;
        wait(job,s.gap * 1000);
      };
      u.onerror = e => {
        if (active()) finish(job,e.error === 'not-allowed' ? 'BLOCKED' : 'PLAYBACK',e.error);
      };
      job.timer = timer.setTimeout(() => {
        if (active()) finish(job,'TIMEOUT');
      },Math.max(12000,Math.ceil(text.length * 350 / s.speed)));
      publish('speaking');
      if (active()) synth.speak(u);
    } catch (error) {
      finish(job,error.name === 'NotAllowedError' ? 'BLOCKED' : 'PLAYBACK',error);
    }
  }

  /** @param {Segment[]} segments Sequential utterances, including a final gap. */
  function sequence(segments, input) {
    if (disposed) return Promise.resolve(result('DISPOSED'));
    if (doc?.hidden) return Promise.resolve(result('CANCELLED'));
    if (mic) return Promise.resolve(result('BUSY'));
    if (!support.tts) return Promise.resolve(result('UNSUPPORTED'));
    const s = settings(input);
    if (!s || !Array.isArray(segments) || !segments.length ||
      !segments.every(part => nonblank(part?.text) && validSetting('repeat',part.count ?? 1)))
      return Promise.resolve(result('INVALID'));
    if (playJob) finish(playJob,'CANCELLED');
    refresh();
    if (mic || playJob || disposed) return Promise.resolve(result('BUSY'));
    const voice = choose(s);
    const applied = {voice:voice && describe(voice),lang:voice?.lang || s.accent,
      fallback:!voice || locale(voice.lang) !== locale(s.accent) || !!s.voiceURI && s.voiceURI !== voice.voiceURI};
    last = {segments:segments.map(({text,count,lang}) => ({text,count,lang})),settings:s};
    const queue = last.segments.flatMap(part => Array(part.count ?? 1).fill(part));
    return new Promise(resolve => {
      playJob = {resolve,queue,voice,settings:s,applied,i:0};
      speak(playJob);
    });
  }
  function pause() {
    const job = playJob;
    if (!job || state === 'paused') return false;
    job.remaining = state === 'waiting' ? Math.max(0,job.until-now()) : null;
    detach(job);
    if (job.remaining === null) {
      try { synth.cancel(); } catch (error) { finish(job,'PLAYBACK',error); return false; }
    }
    publish('paused');
    return true;
  }
  function resume() {
    if (!playJob || state !== 'paused') return false;
    if (playJob.remaining === null) speak(playJob);
    else wait(playJob,playJob.remaining);
    return true;
  }

  // A missing end event must not silently allow a second engine to start.
  function endMic(job) {
    if (mic !== job) return;
    mic = null;
    timer.clearTimeout(job.timer);
    const r = job.recognition;
    r.onresult = r.onerror = r.onend = r.onnomatch = null;
    job.settle(job.pending ?? result('NO_MATCH'));
    publish(disposed ? 'disposed' : 'idle');
  }
  function stopMic(job, outcome, abort = false) {
    if (mic !== job || job.stopping && !abort) return;
    job.stopping = true;
    job.pending = outcome;
    timer.clearTimeout(job.timer);
    job.timer = timer.setTimeout(() => {
      if (mic !== job) return;
      job.settle(outcome.graded ? result('TIMEOUT','missing end') : outcome);
      try { job.recognition.abort(); } catch { /* remain locked until end */ }
    },drainMs);
    publish('stopping');
    if (mic !== job || job.pending !== outcome) return;
    try {
      if (abort) job.recognition.abort();
      else job.recognition.stop();
    } catch (error) {
      if (mic !== job || abort) return;
      job.pending = result('RECOGNITION',error);
      try { job.recognition.abort(); } catch { /* drain timeout */ }
    }
  }

  /** Call synchronously from the microphone button with its trusted click event. */
  function listen(event,target,input) {
    if (disposed) return Promise.resolve(result('DISPOSED'));
    if (doc?.hidden) return Promise.resolve(result('CANCELLED'));
    if (!support.stt) return Promise.resolve(result('UNSUPPORTED'));
    if (event?.type !== 'click' || !event.isTrusted) return Promise.resolve(result('GESTURE'));
    if (mic) return Promise.resolve(result('BUSY'));
    const s = settings(input);
    if (!s || !nonblank(target)) return Promise.resolve(result('INVALID'));
    last = null;
    if (playJob) finish(playJob,'CANCELLED');
    if (playJob || mic || disposed || synth?.speaking) return Promise.resolve(result('BUSY'));
    return new Promise(resolve => {
      let r;
      try { r = new Recognition(); }
      catch (error) { resolve(result('RECOGNITION',error)); return; }
      const job = mic = {recognition:r, settle(value) {
        if (job.settled) return;
        job.settled = true;
        resolve(value);
      }};
      const active = () => mic === job && !job.stopping;
      try {
        r.lang = s.accent;
        r.continuous = false;
        r.interimResults = false;
        r.maxAlternatives = 5;
        r.onend = () => endMic(job);
        r.onnomatch = () => { if (active()) stopMic(job,result('NO_MATCH'),true); };
        r.onerror = e => {
          if (!active()) return;
          const codes = new Map([['not-allowed','DENIED'],['service-not-allowed','DENIED'],
            ['no-speech','NO_SPEECH'],['audio-capture','MICROPHONE'],['network','NETWORK'],
            ['aborted','CANCELLED']]);
          stopMic(job,result(codes.get(e.error) ?? 'RECOGNITION',e.error),true);
        };
        r.onresult = e => {
          if (!active()) return;
          const final = Array.from(e.results ?? []).slice(e.resultIndex ?? 0).find(x => x.isFinal);
          if (!final) return;
          const alternatives = Array.from(final,({transcript,confidence}) => ({transcript,confidence}))
            .filter(a => nonblank(a.transcript) && /[a-z]/i.test(normalized(a.transcript)));
          if (!alternatives.length) return stopMic(job,result('NO_MATCH'),true);
          const matched = alternatives.find(a => matchesWord(target,a.transcript));
          stopMic(job,result(matched ? 'CORRECT' : 'WRONG',undefined,
            {target,transcript:alternatives[0].transcript,alternatives,matched:matched?.transcript}));
        };
        job.timer = timer.setTimeout(() => {
          if (active()) stopMic(job,result('TIMEOUT'),true);
        },recognitionMs);
        r.start();
        if (active()) publish('listening');
      } catch (error) {
        job.pending = result(error.name === 'NotAllowedError' ? 'DENIED' : 'RECOGNITION',error);
        endMic(job);
      }
    });
  }

  function cancel() {
    last = null;
    if (playJob) finish(playJob,'CANCELLED');
    if (mic && !mic.cancelled) {
      mic.cancelled = true;
      mic.settle(result('CANCELLED'));
      stopMic(mic,result('CANCELLED'),true);
    }
  }
  const hidden = () => { if (doc.hidden) cancel(); };
  synth?.addEventListener?.('voiceschanged',refresh);
  doc?.addEventListener('visibilitychange',hidden);
  refresh();

  return Object.freeze({
    status, support, refresh, sequence, pause, resume, cancel, listen,
    subscribe(fn) {
      if (!disposed) listeners.add(fn);
      fn(status());
      return () => listeners.delete(fn);
    },
    once:(text,s) => sequence([{text}],s),
    repeat:(text,s) => sequence([{text,count:s?.repeat ?? defaults.repeat}],s),
    test:s => sequence([{text:'Welcome to Word Garden.'}],s),
    replay:() => last ? sequence(last.segments,last.settings) : Promise.resolve(result(disposed?'DISPOSED':'INVALID')),
    dispose() {
      if (disposed) return;
      disposed = true;
      cancel();
      if (mic) endMic(mic);
      synth?.removeEventListener?.('voiceschanged',refresh);
      doc?.removeEventListener('visibilitychange',hidden);
      listeners.clear();
      state = 'disposed';
    },
  });
}

/** Phase 08 calls this only for planned items. It owns advancement and grading. */
export function slideAudio(controller, item, step, settings, {answered = false, recognition, bilingual=false} = {}) {
  if(step===7 && bilingual) return controller.sequence([
    {text:item.word},{text:item.meaning,lang:'ko-KR'},
    ...(settings.repeat>1?[{text:item.word,count:settings.repeat-1}]:[]),
    {text:item.example},{text:item.translation,lang:'ko-KR'}
  ],settings);
  if (![1,2,3,4,5,6,7,8].includes(step)) return Promise.resolve(result('INVALID'));
  if (([4,5,8].includes(step) && !answered) || (step === 6 && !recognition?.graded))
    return Promise.resolve(result('DEFERRED'));
  if (step === 5) return controller.sequence([
    {text:item.cloze.answer,count:settings?.repeat ?? defaults.repeat},{text:item.example},
  ],settings);
  return controller.repeat(item.word,settings);
}
