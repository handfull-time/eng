import {freeze, GardenError, nonblank, SIZES} from './config.js';
import {activities,REVERSE,MIXED} from './slide-course.js';

const modes = ['cards','list','slide','meaning','reverse','spelling','listening','mixed'];

/** Compute eligibility independently of progress, skips or mistakes. */
export function plan({index,scope}, mode, step = null) {
  if (!modes.includes(mode) || (mode === 'slide'
      ? !activities.includes(step) : step !== null))
    throw new GardenError('SCOPE',{mode,step});
  const eligible = [], excluded = [];
  for (const id of scope.ids) {
    let reason = null;
    if (!index.item(id)) reason = 'MISSING_ID';
    else if (step === 5) reason = index.cloze(id).reason;
    else if (step === MIXED && !/^[a-z]+$/i.test(index.item(id).word) && index.cloze(id).reason)
      reason = index.meaning(id).reason;
    else if (step === 3 || step === REVERSE || mode === 'meaning' || mode === 'reverse')
      reason = index.meaning(id,{dayIds:scope.type === 'day' ? scope.ids : []}).reason;
    if (reason) excluded.push({id,reason});
    else eligible.push(id);
  }
  return freeze({eligible, excluded, total:scope.ids.length, count:eligible.length,
    canStart:eligible.length > 0});
}

function permutation(order, ids) {
  const set = new Set(ids);
  return Array.isArray(order) && order.length === ids.length && order.every(id => set.delete(id));
}

/** Create a JSON snapshot. No storage access or progress state. */
export function createSession(selection, {mode, step = null, order} = {}) {
  const result = plan(selection, mode, step);
  if (!result.canStart) throw new GardenError('SCOPE',selection.scope.reason ?? 'NO_QUESTIONS');
  const {type,bookIds,day,size,ids,revisions} = selection.scope;
  const sequence = order ?? result.eligible;
  if (!permutation(sequence,result.eligible)) throw new GardenError('SCOPE','order');
  return freeze({sessionId:crypto.randomUUID(), createdAt:new Date().toISOString(),
    mode,step,type,bookIds,day,size,ids,revisions,...result,order:[...sequence]});
}

/** Compare saved membership, never regenerate a DAY or substitute missing items. */
export function validateSession(session, index) {
  const issues = [];
  try {
    const {ids, eligible, excluded, order, revisions, bookIds, type, mode, step} = session;
    if (!nonblank(session.sessionId) || !Number.isFinite(Date.parse(session.createdAt))
        || !SIZES.includes(session.size) || !['day','book','all','ids'].includes(type)
        || !Array.isArray(ids) || !ids.every(nonblank) || new Set(ids).size !== ids.length
        || !Array.isArray(eligible) || !eligible.length || !Array.isArray(excluded)
        || !permutation(order,eligible) || !permutation([...eligible,...excluded.map(e => e.id)],ids)
        || !Array.isArray(bookIds) || !bookIds.length || new Set(bookIds).size !== bookIds.length
        || !bookIds.every(id => nonblank(id) && nonblank(revisions[id]))
        || session.total !== ids.length || session.count !== eligible.length || session.canStart !== true
        || (type === 'day' ? !Number.isInteger(session.day) || session.day < 1 : session.day !== null)
        || (['day','book'].includes(type) && bookIds.length !== 1)
        || (type === 'day' && ids.length > session.size))
      throw new Error('invalid snapshot');
    for (const id of bookIds)
      if (index.book(id)?.revision !== revisions[id]) issues.push({code:'REVISION',id});
    for (const id of ids) {
      if (!index.item(id)) issues.push({code:'MISSING_ID',id});
      else if (!bookIds.includes(index.owner(id))) issues.push({code:'BOOK_ID',id});
    }
    const next = plan({index,scope:{ids,type}},mode,step);
    if (!permutation(next.eligible,eligible)
        || next.excluded.some((e,i) => e.reason !== excluded[i]?.reason || e.id !== excluded[i]?.id))
      issues.push({code:'ELIGIBILITY'});
  } catch {
    issues.push({code:'INVALID_SESSION'});
  }
  return freeze({valid:issues.length === 0, issues});
}
