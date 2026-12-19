const intervals = [0,1,3,7,14,30];
const dayMs = 86400000;

/** Local civil day, independent of the length of a daylight-saving day. */
function calendarDay(date) {
  return Date.UTC(date.getFullYear(),date.getMonth(),date.getDate()) / dayMs;
}

/** Format a civil day without applying the device offset twice. */
export function reviewDate(day) {
  return new Date(day * dayMs).toISOString().slice(0,10);
}

/** Rebuild schedules from immutable study events, including restored sessions. */
export function reviewPlan(state,items,now = new Date()) {
  const today = calendarDay(now);
  const valid = new Set(items.map(w=>w.id));
  const schedule = new Map();
  const pending = new Map();
  const events = Object.entries(state.events)
    .filter(([key,e])=>valid.has(e.id) && (e.outcome==='correct' || e.outcome==='wrong' ||
      (e.outcome==='study' && /:(heard|manual-review|cancel-review)$/.test(key))))
    .map(([key,e])=>({...e,key,time:Date.parse(e.at)}))
    .filter(e=>Number.isFinite(e.time))
    .sort((a,b)=>a.time-b.time);
  for (const {id,time,outcome,key} of events) {
    const day = calendarDay(new Date(time));
    if (key.endsWith(':manual-review')) {
      pending.set(id,{id,stage:0,due:day});
      continue;
    }
    if (key.endsWith(':cancel-review')) {
      pending.delete(id);
      continue;
    }
    if (outcome!=='study' && pending.has(id)) {
      schedule.set(id,pending.get(id));
      pending.delete(id);
    }
    const prior = schedule.get(id);
    const hintKey = key.endsWith(':answer') ? key.slice(0,-7)+':hint:0' : key+':hint';
    if (!prior || outcome==='wrong') {
      schedule.set(id,{id,stage:0,due:day});
    } else if (outcome==='correct' && !state.events[hintKey] && day>=prior.due) {
      const stage = Math.min(prior.stage+1,intervals.length-1);
      schedule.set(id,{id,stage,due:day+intervals[stage]});
    }
  }
  for (const [id,entry] of pending) schedule.set(id,entry);
  for (const id of valid) {
    if (!schedule.has(id) && state.progressById[id]?.status==='review')
      schedule.set(id,{id,stage:0,due:today});
  }
  const sorted = [...schedule.values()].sort((a,b)=>a.due-b.due);
  const due = sorted.filter(r=>r.due<=today);
  return {today,schedule,due,overdue:due.filter(r=>r.due<today).length,next:sorted[due.length]?.due};
}
