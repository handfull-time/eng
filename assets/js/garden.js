import {KEY} from './storage.js';
import {createSession, plan} from './learning-session.js';
import {makeDays,resolveScope} from './learning-scope.js';

export const DEV_KEY = 'word-garden-dev-07:' + KEY;
export const modes = Object.freeze({meaning:'영어 → 뜻',reverse:'뜻 → 영어',spelling:'스펠링',
  listening:'듣고 쓰기',mixed:'혼합'});
export const posNames = {noun:'명사 · n.',verb:'동사 · v.',adjective:'형용사 · adj.',adverb:'부사 · adv.'};

/** Only the isolated namespace is accessible, including during migration previews. */
export function devStorage(storage) {
  return {
    getItem:key => storage.getItem('word-garden-dev-07:' + key),
    setItem(key,text) {
      if (key !== KEY) throw new Error('READ_ONLY');
      storage.setItem(DEV_KEY,text);
    },
  };
}
export function shuffle(values,random = Math.random) {
  const copy = [...values];
  for (let i=copy.length-1;i>0;i--) {
    const j = Math.floor(random()*(i+1));
    [copy[i],copy[j]] = [copy[j],copy[i]];
  }
  return copy;
}

export function statusOf(p) {
  return p?.error || p?.status === 'review' ? 'review' : p?.status ?? 'unknown';
}
export function filterItems({index,scope},state,{query='',pos='',flag=''} = {}) {
  const matches = new Set(index.search(query,pos).map(w=>w.id));
  return scope.ids.filter(id => {
    const p = state.progressById[id];
    return matches.has(id) && (!flag || (flag === 'favorite' ? p?.favorite : statusOf(p) === flag));
  });
}
export function summarize(ids,state) {
  const stats = {total:ids.length,favorite:0,known:0,review:0,unknown:0,correct:0,wrong:0,skip:0};
  const selected = new Set(ids);
  for (const id of ids) {
    const p = state.progressById[id];
    stats[statusOf(p)]++;
    if (p?.favorite) stats.favorite++;
  }
  for (const e of Object.values(state.events)) {
    if (selected.has(e.id) && e.outcome !== 'study' &&
        state.sessions[e.sessionId]?.snapshot.mode !== 'slide') stats[e.outcome]++;
  }
  return stats;
}
export const rate = (n,total) => total ? Math.round(n/total*100)+'%' : '기록 없음';

export function voiceNote(voices,s) {
  const v = voices.find(x=>x.voiceURI === s.voiceURI);
  if (s.voiceURI && !v) return '저장된 음성이 없어 다른 영어 음성을 사용합니다.';
  if (v && v.lang.replace('_','-').toLowerCase() !== s.accent.toLowerCase())
    return '선택한 억양과 달라 해당 억양의 음성을 우선합니다.';
  return voices.length ? '사용 가능한 영어 음성 '+voices.length+'개' : '브라우저 기본 영어 음성 사용';
}

/** Sample the original IDs once. Preserve the parent DAY for full-size quizzes. */
export function startQuiz(selection,store,mode,limit = Infinity,random = Math.random,parent = null) {
  const {index,scope} = selection;
  let source = selection;
  if (parent || limit < scope.count) {
    const ids = parent ? parent.retry : shuffle(scope.ids,random).slice(0,limit);
    source = {index,scope:resolveScope(index,{type:'ids',ids,size:scope.size})};
  }
  const preview = plan(source,mode);
  if (!preview.canStart) return {preview};
  const snapshot = createSession(source,{mode,order:shuffle(preview.eligible,random)});
  // Retry sessions link to the first attempt through the opaque session ID.
  const root = parent?.snapshot.sessionId.split('~')[0];
  const session = root ? {...snapshot,sessionId:root+'~'+snapshot.sessionId} : snapshot;
  store.saveSession(session);
  return {preview,id:session.sessionId};
}

function seeded(token) {
  let seed = 1;
  for (const ch of token) seed = Math.imul(31,seed)+ch.charCodeAt(0) | 0;
  return () => ((seed = Math.imul(1664525,seed)+1013904223 >>> 0) / 4294967296);
}

/** The public prompt omits the answer key. A saved token reproduces the question. */
export function question(index,record,canListen = true) {
  const {snapshot:s,position} = record;
  const id = s.order[position];
  if (!id) return null;
  const w = index.item(id), token = s.sessionId+':'+position;
  const random = seeded(token);
  const day = makeDays(index.book(index.owner(id)),s.size).find(d=>d.ids.includes(id));
  const candidates = index.meaning(id,{dayIds:day?.ids});
  let mode = s.mode;
  if (mode === 'mixed') {
    const types = ['spelling',...(canListen ? ['listening'] : []),
      ...(candidates.reason ? [] : ['meaning','reverse'])];
    mode = types[Math.floor(random()*types.length)];
  }
  const choice = ['meaning','reverse'].includes(mode);
  const options = choice ? shuffle([w,...candidates.choices],random).map(o=>({
    id:o.id,label:mode === 'meaning' ? o.meaning : o.word,
  })) : [];
  return {mode,token,options,prompt:mode === 'meaning' ? w.word :
    mode === 'listening' ? '듣고 단어를 입력하세요' : w.meaning};
}

/** Locate a rejected choice even after leaving or reloading the session. */
export function rejectedChoice(events,q) {
  return q.options.find(o=>Object.hasOwn(events,q.token+':miss:'+o.id))?.id;
}

/** Persist the first choice miss without advancing or scoring it. */
export function grade(store,sessionId,token,given,{skip=false,hint=false,canListen=true} = {}) {
  const base = store.state;
  const resumed = store.resume(sessionId);
  if (!resumed.valid) return null;
  const record = resumed.record;
  const q = question(store.index,record,canListen);
  if (!q || q.token !== token || Object.hasOwn(base.events,token)) return null;
  const id = record.snapshot.order[record.position], item = store.index.item(id);
  const value = given.trim();
  if (!skip && (!value || (q.options.length && !q.options.some(o=>o.id === value)))) return null;
  const correct = q.options.length ? value === id : value.toLowerCase() === item.word.toLowerCase();
  if (!skip && q.options.length && !correct) {
    const rejected = rejectedChoice(base.events,q);
    if (rejected===value) return null;
    if (!rejected) {
      store.record(token+':miss:'+value,id,'study',sessionId);
      return {outcome:'retry'};
    }
  }
  const outcome = skip ? 'skip' : correct ? 'correct' : 'wrong';
  const next = structuredClone(base), r = next.sessions[sessionId];
  hint ||= Object.hasOwn(base.events,token+':hint');
  next.events[token] = {id,sessionId,outcome,at:store.clock()};
  r.position++;
  if (!skip) {
    r.completed.push(id);
    const p = next.progressById[id] ??= {favorite:false,status:null,error:false};
    if (!correct) {
      r.retry.push(id);
      p.status = 'review';
      p.error = true;
    } else if (!hint) {
      p.error = false;
      if (p.status === 'review') p.status = null;
    }
  }
  store.commit(base,next);
  return {outcome,item,given:q.options.find(o=>o.id === value)?.label ?? value};
}

export function score(record) {
  const total = record.completed.length;
  return {correct:total-record.retry.length,total,skipped:record.position-total,
    excluded:record.snapshot.excluded.length};
}
