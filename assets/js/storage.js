import {DEFAULT_SIZE, SIZES, freeze, nonblank} from './config.js';
import {validateSession} from './learning-session.js';

export const KEY = 'word-garden-unified-v1';
// Data shape, independent of the storage namespace, write revision and app release.
export const DATA_VERSION=1;
export const FOCUS = 'word-garden-ubm-001-050-v1';
export const SLIDE = 'word-garden-slide-50-20261217-v1';
export const defaults = freeze({size:DEFAULT_SIZE, accent:'en-US', speed:0.9, voiceURI:'',
  repeat:3, gap:0.6, hint:2, random:false, autoPlay:true});

export class StorageError extends Error {
  constructor(code, detail) {
    super(code);
    this.code = code;
    this.detail = detail;
  }
}

export function requireValid(ok, detail, code = 'INVALID') {
  if (!ok) throw new StorageError(code,detail);
}
export const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
export const count = n => Number.isSafeInteger(n) && n >= 0;
const timestamp = x => typeof x === 'string' && Number.isFinite(Date.parse(x));
export const safeKey = k => nonblank(k) && !(k in Object.prototype);
export function exact(value, keys) {
  requireValid(object(value) && Object.keys(value).length === keys.length
    && keys.every(k => Object.hasOwn(value,k)),keys);
}
export function parse(text) {
  try { return JSON.parse(text); }
  catch (error) { throw new StorageError('JSON', error); }
}

export function validSetting(key, v) {
  switch (key) {
    case 'size': return SIZES.includes(v);
    case 'accent': return ['en-US','en-GB'].includes(v);
    case 'voiceURI': return typeof v === 'string';
    case 'speed': return typeof v === 'number' && Number.isInteger(v * 10) && v >= .6 && v <= 1.2;
    case 'gap': return typeof v === 'number' && Number.isInteger(v * 10) && v >= .2 && v <= 2;
    case 'repeat': case 'hint': return Number.isInteger(v) && v >= 1 && v <= 5;
    case 'random': case 'autoPlay': return typeof v === 'boolean';
    default: return false;
  }
}

export function initial() {
  return {schemaVersion:DATA_VERSION, revision:0, updatedAt:null, settings:{...defaults}, origins:{},
    progressById:{}, events:{}, quizByBook:{}, sessions:{}, legacySlides:{}, imports:{}, pending:{}};
}

/** Only a single namespace is writable. maxBytes is an optional application limit. */
export function adapter(storage, maxBytes = Infinity) {
  function read(key = KEY) {
    try { return storage.getItem(key); }
    catch (error) { throw new StorageError('ACCESS', error); }
  }
  function size(text) {
    const bytes = (KEY.length + text.length) * 2;
    requireValid(bytes <= maxBytes, bytes, 'QUOTA');
    return bytes;
  }
  function write(expected, text) {
    size(text);
    requireValid(read() === expected, KEY, 'STALE');
    try { storage.setItem(KEY,text); }
    catch (error) {
      throw new StorageError(error.name === 'QuotaExceededError' ? 'QUOTA' :
        error.name === 'SecurityError' ? 'ACCESS' : 'WRITE',error);
    }
    try { requireValid(read() === text, KEY, 'UNVERIFIED'); }
    catch (error) { throw new StorageError('UNVERIFIED',error); }
  }
  return {read,size,write};
}

/** position is the next index in order. No live browser objects are allowed. */
export function checkProgress(record, index, live = true) {
  exact(record,['snapshot','position','completed','retry']);
  const {snapshot:s,position,completed,retry} = record;
  exact(s,['sessionId','createdAt','mode','step','type','bookIds','day','size','ids','revisions',
    'eligible','excluded','total','count','canStart','order']);
  requireValid(Array.isArray(s.bookIds) && s.bookIds.every(safeKey) && Array.isArray(s.excluded)
    && Array.isArray(s.ids) && s.ids.every(id => nonblank(id) && /^[a-z][a-z0-9]*-[0-9]{4,}$/.test(id)),
    'snapshot');
  exact(s.revisions,s.bookIds);
  for (const e of s.excluded) {
    exact(e,['id','reason']);
    requireValid(nonblank(e.reason),'reason');
  }
  const result = validateSession(s,index);
  requireValid(live ? result.valid : !result.issues.some(e => e.code === 'INVALID_SESSION'),
    result.issues,'SESSION');
  requireValid(timestamp(s.createdAt) && safeKey(s.sessionId) && count(position) && position <= s.count,
    position,'POSITION');
  const before = new Set(s.order.slice(0,position));
  for (const list of [completed,retry]) requireValid(Array.isArray(list)
    && new Set(list).size === list.length && list.every(id => before.has(id)), 'progress IDs','POSITION');
}

/** Validate archive structure separately from current catalog compatibility. */
export function validateState(state, index, live = true) {
  requireValid(object(state),'root');
  requireValid(state.schemaVersion === DATA_VERSION,state.schemaVersion,'VERSION');
  exact(state,Object.keys(initial()));
  requireValid(count(state.revision) && (state.revision === 0 ? state.updatedAt === null :
    timestamp(state.updatedAt)), 'revision/time');
  exact(state.settings,Object.keys(defaults));
  for (const [k,v] of Object.entries(state.settings)) requireValid(validSetting(k,v),k);
  const item = id => typeof id === 'string' && /^[a-z][a-z0-9]*-[0-9]{4,}$/.test(id)
    && (!live || index.item(id));
  for (const name of ['origins','progressById','events','quizByBook','sessions','legacySlides','imports','pending']) {
    requireValid(object(state[name]) && Object.keys(state[name]).every(safeKey),name);
  }
  for (const [key,source] of Object.entries(state.origins))
    requireValid(Object.hasOwn(defaults,key) && ['user',FOCUS,SLIDE].includes(source),key);
  for (const [id,p] of Object.entries(state.progressById)) {
    exact(p,['favorite','status','error']);
    requireValid(item(id) && typeof p.favorite === 'boolean' && typeof p.error === 'boolean'
      && [null,'known','review'].includes(p.status),id);
  }
  for (const event of Object.values(state.events)) {
    exact(event,['id','outcome','at','sessionId']);
    requireValid(item(event.id) && timestamp(event.at)
      && ['correct','wrong','skip','study'].includes(event.outcome),'event');
    if (event.sessionId !== null) {
      const eligible = state.sessions[event.sessionId]?.snapshot?.eligible;
      requireValid(safeKey(event.sessionId) && Array.isArray(eligible)
        && eligible.includes(event.id),'event.sessionId');
    }
  }
  for (const [id,q] of Object.entries(state.quizByBook)) {
    exact(q,['total','correct']);
    requireValid(/^[a-z][a-z0-9]*$/.test(id) && (!live || index.book(id))
      && count(q.total) && count(q.correct) && q.correct <= q.total,id);
  }
  for (const [id,r] of Object.entries(state.sessions)) {
    checkProgress(r,index,live);
    requireValid(id === r.snapshot.sessionId,id);
  }
  for (const [key,r] of Object.entries(state.imports)) {
    exact(r,['version','raw','at']);
    requireValid([FOCUS,SLIDE].includes(key) && r.version === 1 && timestamp(r.at)
      && typeof r.raw === 'string' && object(parse(r.raw)),key);
  }
  for (const [key,r] of Object.entries(state.pending)) {
    exact(r,['raw','reasons']);
    requireValid([FOCUS,SLIDE].includes(key) && typeof r.raw === 'string'
      && Array.isArray(r.reasons) && r.reasons.length && r.reasons.every(nonblank),key);
  }
  for (const [key,g] of Object.entries(state.legacySlides)) {
    exact(g,['group','step','status','order','i','round','missed','first','hints']);
    requireValid([1,2].includes(g.group) && Number.isInteger(g.step) && g.step >= 1 && g.step <= 7
      && key === g.group + ':' + g.step && ['running','complete','skipped'].includes(g.status)
      && count(g.i) && count(g.round) && count(g.hints) && Array.isArray(g.order)
      && g.order.length && g.i <= g.order.length && Array.isArray(g.missed) && object(g.first)
      && new Set(g.order).size === g.order.length && new Set(g.missed).size === g.missed.length
      && [...g.order,...g.missed,...Object.keys(g.first)].every(id => item(id) && id.startsWith('book002-'))
      && Object.values(g.first).every(v => typeof v === 'boolean'),key);
  }
}

export const blankProgress = () => ({favorite:false,status:null,error:false});

/** Open an injected Storage-compatible object. No writes until an explicit command. */
export function openStore({storage,index,clock = () => new Date().toISOString(),maxBytes}) {
  const io = adapter(storage,maxBytes);
  let raw = io.read();
  let state = raw === null ? initial() : parse(raw);
  validateState(state,index,false);
  freeze(state);

  function preview(next) {
    const candidate = structuredClone(next);
    candidate.revision = state.revision + 1;
    candidate.updatedAt = clock();
    validateState(candidate,index,false);
    const text = JSON.stringify(candidate);
    return {candidate,text,bytes:io.size(text)};
  }
  function commit(base,next) {
    requireValid(base === state, 'revision','STALE');
    const {candidate,text} = preview(next);
    io.write(raw,text);
    raw = text;
    state = freeze(candidate);
    return state;
  }
  function update(change) {
    const base = state, next = structuredClone(base);
    change(next);
    return commit(base,next);
  }
  return Object.freeze({
    index,clock,preview,commit,
    get state() {return state;},
    stale: () => io.read() !== raw,
    legacy(key) {
      requireValid([FOCUS,SLIDE].includes(key),key);
      return io.read(key);
    },
    configure(patch) {
      return update(s => {
        requireValid(object(patch),'settings');
        for (const [k,v] of Object.entries(patch)) {
          requireValid(validSetting(k,v),k);
          s.settings[k] = v;
          s.origins[k] = 'user';
        }
      });
    },
    mark(id,patch) {
      requireValid(index.item(id) && object(patch),id);
      return update(s => {
        const p = s.progressById[id] ??= blankProgress();
        const wasReview = p.status === 'review';
        for (const [k,v] of Object.entries(patch)) {
          requireValid(Object.hasOwn(p,k),k);
          p[k] = v;
        }
        if (Object.hasOwn(patch,'status') && wasReview !== (patch.status === 'review')) {
          const at = clock();
          const action = wasReview ? 'cancel-review' : 'manual-review';
          const key = [id,at,Object.keys(s.events).length,action].join(':');
          s.events[key] = {id,outcome:'study',at,sessionId:null};
        }
        if (patch.status === 'known') p.error = false;
      });
    },
    record(eventId,id,outcome,sessionId = null) {
      requireValid(safeKey(eventId) && index.item(id),id);
      const old = state.events[eventId];
      if (old) {
        requireValid(old.id === id && old.outcome === outcome && old.sessionId === sessionId,eventId,'CONFLICT');
        return state;
      }
      return update(s => {
        s.events[eventId] = {id,outcome,sessionId,at:clock()};
        if (outcome === 'wrong') {
          const p = s.progressById[id] ??= blankProgress();
          p.status = 'review';
          p.error = true;
        }
      });
    },
    /** Derived history only. Legacy aggregate scores stay in quizByBook. */
    history(id) {
      requireValid(index.item(id),id);
      const result = {correct:0,wrong:0,skip:0,study:0};
      for (const event of Object.values(state.events))
        if (event.id === id) result[event.outcome]++;
      return freeze(result);
    },
    saveSession(snapshot,{position = 0,completed = [],retry = []} = {}) {
      const r = {snapshot,position,completed,retry};
      checkProgress(r,index);
      const old = state.sessions[snapshot.sessionId];
      requireValid(!old || JSON.stringify(old.snapshot) === JSON.stringify(snapshot),'snapshot','CONFLICT');
      return update(s => {s.sessions[snapshot.sessionId] = r;});
    },
    resume(id) {
      const r = state.sessions[id];
      if (!safeKey(id) || !r) return {valid:false,issues:[{code:'NOT_FOUND'}]};
      const result = validateSession(r.snapshot,index);
      return result.valid ? {...result,record:r} : result;
    },
    reset({approve = false} = {}) {
      requireValid(approve === true,'reset','APPROVAL');
      return commit(state,{...initial(),imports:state.imports,pending:state.pending});
    },
  });
}
