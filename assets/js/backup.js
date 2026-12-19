import {exact, parse, requireValid, validateState} from './storage.js';
import {freeze} from './config.js';

const editions = index => Object.fromEntries(index.books.map(b => [b.bookId,b.revision]));
const equal = (a,b) => JSON.stringify(a) === JSON.stringify(b);

/** Keep the exported string off-device before a destructive operation. */
export function exportBackup(store) {
  return JSON.stringify({kind:'unified',backupVersion:1,exportedAt:store.clock(),
    books:editions(store.index),state:store.state});
}

/** Preview the final serialized size, additions and collisions without any trial writes. */
export function previewRestore(store,text,mode = 'merge') {
  requireValid(['merge','replace'].includes(mode) && typeof text === 'string','mode/text');
  const file = parse(text);
  exact(file,['kind','backupVersion','exportedAt','books','state']);
  requireValid(file.kind === 'unified' && file.backupVersion === 1,'backup','VERSION');
  requireValid(typeof file.exportedAt === 'string' && Number.isFinite(Date.parse(file.exportedAt)),'date');
  const current = editions(store.index);
  requireValid(file.books && typeof file.books === 'object' && !Array.isArray(file.books)
    && Object.keys(file.books).length > 0,'books');
  for (const [id,rev] of Object.entries(file.books))
    requireValid(Object.hasOwn(current,id) && current[id] === rev,id,'REVISION');
  const incoming = file.state, base = store.state;
  validateState(incoming,store.index);
  const referenced = new Set([...Object.keys(incoming.quizByBook),
    ...Object.keys(incoming.progressById).map(store.index.owner),
    ...Object.values(incoming.events).map(e => store.index.owner(e.id)),
    ...Object.values(incoming.sessions).flatMap(r => r.snapshot.bookIds)]);
  for (const id of referenced) requireValid(Object.hasOwn(file.books,id),id,'REVISION');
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
  return {summary:freeze({mode,bytes,added,removed,conflicts}),before:exportBackup(store),
    commit({approve = false} = {}) {
      requireValid(mode !== 'replace' || approve === true,mode,'APPROVAL');
      requireValid(store.state === base && !store.stale(),mode,'STALE');
      return equal(next,base) ? base : store.commit(base,next);
    }};
}
