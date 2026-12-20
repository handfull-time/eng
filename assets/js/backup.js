import {DATA_VERSION,StorageError,exact,parse,requireValid,validateState} from './storage.js';
import {APP_VERSION} from './pwa-version.js';
import {calendarDay} from './review.js';
import {freeze} from './config.js';

const editions = index => Object.fromEntries(index.books.map(b => [b.bookId,b.revision]));
const equal = (a,b) => JSON.stringify(a) === JSON.stringify(b);
export const BACKUP_VERSION=2;
const reminderDays=7;
const hasRecords=state=>['events','sessions','origins','progressById','quizByBook','legacySlides','imports','pending']
  .some(key=>Object.keys(state[key]).length>0);

/** Keep the exported string off-device before a destructive operation. */
export function exportBackup(store) {
  return JSON.stringify({kind:'unified',backupVersion:BACKUP_VERSION,dataVersion:DATA_VERSION,
    appVersion:APP_VERSION,exportedAt:store.clock(),
    books:editions(store.index),state:store.state});
}

/** Decode the envelope before validating data, without changing the original file. */
export function readBackup(store,text){
  const file = parse(text);
  const fields=['kind','backupVersion','exportedAt','books','state'];
  requireValid(file?.kind==='unified' && [1,BACKUP_VERSION].includes(file.backupVersion),'backup','VERSION');
  if(file.backupVersion===BACKUP_VERSION){
    fields.push('dataVersion','appVersion');
    requireValid(file.dataVersion===DATA_VERSION && file.dataVersion===file.state?.schemaVersion,'data','VERSION');
    requireValid(typeof file.appVersion==='string' && /^\d+\.\d+\.\d+$/.test(file.appVersion),'appVersion');
  }
  exact(file,fields);
  requireValid(typeof file.exportedAt === 'string' && Number.isFinite(Date.parse(file.exportedAt)),'date');
  const current = editions(store.index);
  requireValid(file.books && typeof file.books === 'object' && !Array.isArray(file.books)
    && Object.keys(file.books).length > 0,'books');
  for (const [id,rev] of Object.entries(file.books))
    requireValid(Object.hasOwn(current,id) && current[id] === rev,id,'REVISION');
  const incoming = file.state;
  validateState(incoming,store.index);
  const referenced = new Set([...Object.keys(incoming.quizByBook),
    ...Object.keys(incoming.progressById).map(store.index.owner),
    ...Object.values(incoming.events).map(e => store.index.owner(e.id)),
    ...Object.values(incoming.sessions).flatMap(r => r.snapshot.bookIds)]);
  for (const id of referenced) requireValid(Object.hasOwn(file.books,id),id,'REVISION');
  return file;
}

/** Preview the final serialized size, additions and collisions without any trial writes. */
export function previewRestore(store,text,mode = 'merge') {
  requireValid(['merge','replace'].includes(mode) && typeof text === 'string','mode/text');
  const file=readBackup(store,text);
  const incoming=file.state,base=store.state;
  const next = structuredClone(mode === 'merge' ? base : incoming);
  const conflicts = [], added = [], removed = [];
  for (const section of ['imports','pending','legacySlides','quizByBook','progressById','sessions','events']) {
    for (const [id,value] of Object.entries(incoming[section])) {
      const path = section + '.' + id;
      if (mode === 'merge' && section === 'events' && value.sessionId !== null
          && base.sessions[value.sessionId] && !equal(base.events[id],value)) {
        // Replaying a foreign event against the retained cursor can skip a question.
        conflicts.push(path);
      } else if (!Object.hasOwn(base[section],id)) {
        next[section][id] = value;
        added.push(path);
      } else if (!equal(base[section][id],value)) {
        conflicts.push(path);
        if (section === 'imports') next.imports[id] = base.imports[id];
      }
    }
    if (mode === 'replace') for (const id of Object.keys(base[section])) {
      if (section === 'imports') next.imports[id] = base.imports[id];
      else if (!Object.hasOwn(incoming[section],id)) removed.push(section + '.' + id);
    }
  }
  for (const key of Object.keys(incoming.settings)) {
    if (base.settings[key] !== incoming.settings[key] && (incoming.origins[key] || mode === 'replace')) {
      if (base.origins[key]) conflicts.push('settings.' + key);
      else added.push('settings.' + key);
    }
    if (mode === 'merge' && !base.origins[key] && incoming.origins[key]) {
      next.settings[key] = incoming.settings[key];
      next.origins[key] = incoming.origins[key];
    }
  }
  validateState(next,store.index);
  const {bytes} = store.preview(next);
  const {backupVersion,exportedAt,appVersion}=file;
  return {summary:freeze({mode,bytes,added,removed,conflicts,backupVersion,exportedAt,appVersion,dataVersion:incoming.schemaVersion}),before:exportBackup(store),
    commit({approve = false} = {}) {
      requireValid(mode !== 'replace' || approve === true,mode,'APPROVAL');
      requireValid(store.state === base && !store.stale(),mode,'STALE');
      return equal(next,base) ? base : store.commit(base,next);
    }};
}

/** Separate device-only receipts from both study data and the one local recovery slot. */
export function backupGuard(store,storage,key){
  const receipt=key+':backup-status',slot=key+':before-change';
  const validDate=value=>typeof value==='string' && Number.isFinite(Date.parse(value));
  function status(){
    let data;
    try{data=JSON.parse(storage.getItem(receipt));}catch{data=null;}
    const last=validDate(data?.last)?data.last:null;
    const pending=validDate(data?.pending)?data.pending:null;
    const now=calendarDay(new Date(store.clock()));
    const due=hasRecords(store.state) && (!last || Date.parse(store.state.updatedAt)>Date.parse(last)) &&
      (!last || now-calendarDay(new Date(last))>=reminderDays);
    return {last,pending,due:!!due};
  }
  function write(name,text){
    try{
      storage.setItem(name,text);
      requireValid(storage.getItem(name)===text,name,'COPY');
    }catch(e){
      throw new StorageError(e.name==='QuotaExceededError'?'QUOTA':'COPY',e);
    }
  }
  return {
    status,
    requested(text){
      write(receipt,JSON.stringify({last:status().last,pending:parse(text).exportedAt}));
    },
    verify(text){
      const file=readBackup(store,text);
      requireValid(!store.stale(),key,'STALE');
      requireValid(equal(file.state,store.state),'snapshot','DIFFERENT');
      const last=file.exportedAt;
      requireValid(Date.parse(last)<=Date.parse(store.clock()),'date');
      write(receipt,JSON.stringify({last,pending:null}));
    },
    recovery:()=>storage.getItem(slot),
    protect(){
      requireValid(!store.stale(),key,'STALE');
      // Repeating a reset must not replace the last useful copy with an empty one.
      if(!hasRecords(store.state)) return;
      const text=exportBackup(store);
      readBackup(store,text);
      write(slot,text);
    }
  };
}
