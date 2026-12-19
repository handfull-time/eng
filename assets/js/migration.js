import {FOCUS, SLIDE, blankProgress, count, object, parse, requireValid, validSetting,
  validateState} from './storage.js';
import {freeze} from './config.js';

const sources = [FOCUS,SLIDE];
const bookFor = key => key === FOCUS ? 'book001' : 'book002';

/** Capture exact original strings, including corrupt JSON, without modifying legacy keys. */
export function exportLegacy(store) {
  const originals = Object.fromEntries(sources.map(key => [key,store.legacy(key)]));
  return JSON.stringify({kind:'legacy',backupVersion:1,exportedAt:store.clock(),originals});
}

function lookupMap(mapping,key,index,errors) {
  const lookup = new Map(), used = new Set();
  for (const row of mapping.entries) {
    if (row?.storageKey !== key) continue;
    const {legacyId,bookId,itemId,word} = row;
    if (!count(legacyId) || legacyId === 0 || bookFor(key) !== bookId
        || index.owner(itemId) !== bookId || index.item(itemId)?.word !== word
        || lookup.has(legacyId) || used.has(itemId)) {
      errors.push('mapping:' + legacyId);
      continue;
    }
    lookup.set(legacyId,itemId);
    used.add(itemId);
  }
  return lookup;
}

function convert(store,mapping,key,raw,next,report) {
  const old = parse(raw);
  requireValid(object(old),'root');
  const bid = bookFor(key);
  const lookup = lookupMap(mapping,key,store.index,report.errors);
  const idFor = n => {
    if (!lookup.has(n)) {
      report.orphans.push(String(n));
      throw new Error('unmapped');
    }
    return lookup.get(n);
  };
  const progress = {};
  const row = n => progress[idFor(n)] ??= blankProgress();
  const slide = key === SLIDE;
  const known = ['favorites','status','errors','total','correct','scope','accent','speed'];
  if (slide) known.push('voiceURI','slideSettings','slideSessions');
  for (const field of Object.keys(old)) if (!known.includes(field)) report.preserved.push(field);
  requireValid(known.some(k => Object.hasOwn(old,k)),'unknown source');
  if ('scope' in old) {
    const scopes = ['all','review','favorite','unknown','1','2',...(slide ? [] : ['3','4','5'])];
    if (!scopes.includes(old.scope)) report.preserved.push('scope:invalid');
    report.preserved.push('scope');
  }
  for (const field of ['status','errors']) {
    if (!(field in old)) continue;
    requireValid(object(old[field]),field);
    for (const [id,v] of Object.entries(old[field])) {
      if (!/^[1-9][0-9]*$/.test(id) || !lookup.has(Number(id))) {
        report.orphans.push(id);
        continue;
      }
      if (field === 'errors' && v === true) row(Number(id)).error = true;
      else if (field === 'status' && ['review','known'].includes(v)) row(Number(id)).status = v;
      else report.errors.push(field + '.' + id);
    }
  }
  if ('favorites' in old) {
    requireValid(Array.isArray(old.favorites),'favorites');
    for (const id of old.favorites) {
      if (lookup.has(id)) row(id).favorite = true;
      else report.orphans.push(String(id));
    }
  }
  for (const [id,p] of Object.entries(progress)) {
    if (next.progressById[id]) report.conflicts.push(id);
    else next.progressById[id] = p;
  }
  report.items = Object.keys(progress).length;
  if ('total' in old || 'correct' in old) {
    requireValid(count(old.total) && count(old.correct) && old.correct <= old.total,'total/correct');
    if (next.quizByBook[bid]) report.conflicts.push('quizByBook.' + bid);
    else next.quizByBook[bid] = {total:old.total,correct:old.correct};
  }

  function setting(field,value) {
    if (!validSetting(field,value)) {
      report.preserved.push(field + ':invalid');
      return;
    }
    const origin = next.origins[field];
    if (origin && next.settings[field] !== value) report.settingsConflicts.push(field);
    if (!origin || (origin === FOCUS && slide)) {
      next.settings[field] = value;
      next.origins[field] = key;
    }
  }
  for (const field of slide ? ['accent','speed','voiceURI'] : ['accent','speed'])
    if (field in old) setting(field,old[field]);
  if (slide && 'slideSettings' in old) {
    requireValid(object(old.slideSettings),'slideSettings');
    for (const [k,v] of Object.entries(old.slideSettings)) {
      if (['repeat','gap','hint','random'].includes(k)) setting(k,v);
      else report.preserved.push('slideSettings.' + k);
    }
  }
  if (slide && 'slideSessions' in old) {
    requireValid(object(old.slideSessions),'slideSessions');
    for (const [slot,g] of Object.entries(old.slideSessions)) {
      requireValid(/^[12]:[1-7]$/.test(slot) && object(g) && object(g.first)
        && Array.isArray(g.order) && Array.isArray(g.missed),'slideSessions.' + slot);
      const first = Object.fromEntries(Object.entries(g.first).map(([n,v]) => {
        requireValid(/^[1-9][0-9]*$/.test(n),'first.' + n);
        return [idFor(Number(n)),v];
      }));
      if (next.legacySlides[slot]) report.conflicts.push('legacySlides.' + slot);
      else next.legacySlides[slot] = {...g,order:g.order.map(idFor),missed:g.missed.map(idFor),first};
    }
  }
}

/** Read-only preview. The returned commit checks both originals and store revision again. */
export function previewMigration(store,mapping) {
  requireValid(mapping?.schemaVersion === '1.0.0' && Array.isArray(mapping.entries),'mapping');
  const base = store.state;
  const backup = exportLegacy(store);
  const {originals} = parse(backup);
  const reports = {};
  let next = structuredClone(base);
  for (const key of sources) {
    const raw = originals[key];
    const report = reports[key] = {items:0,errors:[],orphans:[],conflicts:[],settingsConflicts:[],preserved:[]};
    if (raw === null) { report.status = 'absent'; continue; }
    requireValid(store.legacy(key) === raw,key,'STALE');
    if (base.imports[key]) {
      report.status = base.imports[key].raw === raw ? 'already' : 'changed';
      if (report.status === 'changed') next.pending[key] = {raw,reasons:['changed']};
      continue;
    }
    const draft = structuredClone(next);
    try {
      convert(store,mapping,key,raw,draft,report);
      validateState(draft,store.index,false);
    } catch (error) {
      report.errors.push(String(error.detail ?? error.message));
    }
    const reasons = [...report.errors,...report.orphans.map(id => 'orphan:' + id),...report.conflicts];
    if (reasons.length) {
      next.pending[key] = {raw,reasons};
      report.status = 'blocked';
    } else {
      delete draft.pending[key];
      draft.imports[key] = {version:1,raw,at:store.clock()};
      next = draft;
      report.status = 'ready';
    }
  }
  const changed = JSON.stringify(next) !== JSON.stringify(base);
  const plannedItems = Object.values(reports).reduce((n,r) => n + (r.status === 'ready' ? r.items : 0),0);
  return {backup,plannedItems,reports:freeze(reports),commit() {
    requireValid(!store.stale() && store.state === base
      && sources.every(k => originals[k] === store.legacy(k)),'migration','STALE');
    return changed ? store.commit(base,next) : base;
  }};
}
