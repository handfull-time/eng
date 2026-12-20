import {resolveScope} from './learning-scope.js';
import {calendarDay} from './review.js';
import {slideState} from './slide-session.js';
import {stageTitle} from './slide-course.js';
import {modes} from './garden.js';

/** Count consecutive local study dates. Yesterday stays active until today ends. */
export function studyStreak(events,now=new Date()) {
  const days=new Set();
  for (const [key,event] of Object.entries(events)) {
    if (event.outcome==='correct' || event.outcome==='wrong' ||
        (event.outcome==='study' && (key.startsWith('card-day:') || key.endsWith(':heard') || key.endsWith(':viewed'))))
      days.add(calendarDay(new Date(event.at)));
  }
  const today=calendarDay(now);
  let end=days.has(today)?today:today-1;
  let count=0;
  while (days.has(end-count)) count++;
  return {count,today:days.has(today)};
}

/** Preserve only scope identifiers and revision metadata, never vocabulary text. */
export function scopeInfo(s) {
  return {type:s.type,bookId:s.bookIds[0],day:s.day,size:s.size,
    ids:s.type==='ids'?s.ids:undefined,revisions:s.revisions};
}

/** A changed book or membership cannot reuse a card cursor. */
export function restoreScope(index,input) {
  try {
    const s=resolveScope(index,input);
    if (s.count && s.bookIds.length===Object.keys(input.revisions).length &&
        s.bookIds.every(id=>input.revisions[id]===s.revisions[id])) return s;
  } catch { /* Invalid local bookmark. Keep the validated study store available. */ }
  return null;
}

export function scopeLabel(index,s) {
  if (s.type==='all') return '전체 교재';
  if (s.type==='ids') return '직접 선택 · '+s.count+'개';
  return index.book(s.bookIds[0]).title+(s.day?' · DAY '+String(s.day).padStart(2,'0'):'');
}

/** Return only actionable, validated sessions. A slide can have pending retry rounds. */
function sessionTask(store,id,review=false) {
  const result=store.resume(id);
  if (!result.valid) return null;
  const record=result.record,s=record.snapshot;
  const scope=restoreScope(store.index,scopeInfo(s));
  if (!scope || !s.count) return null;
  if (s.mode==='slide') {
    const v=slideState(record,store.state.events);
    if (!v.current && v.phase!=='review') return null;
    return {kind:'slide',id,scope,title:stageTitle(s.step),position:v.current?.i+1 || 0,total:v.current?.length,
      progress:v.phase==='review'?'오답 복습 대기':(v.current.round?'오답 복습 · ':'')+(v.current.i+1)+' / '+v.current.length};
  }
  if (record.position>=s.count || !Object.hasOwn(modes,s.mode)) return null;
  return {kind:review?'review':'quiz',id,scope,title:(review?'오늘 복습':'퀴즈')+' · '+modes[s.mode],
    position:record.position+1,total:s.count,progress:(record.position+1)+' / '+s.count};
}

/** Both the dashboard and the destination revalidate against the current catalog. */
export function continuation(store,bookmark) {
  if (bookmark?.kind==='card') {
    const scope=restoreScope(store.index,bookmark.scope);
    const {order,cursor,reverse}=bookmark;
    if (!scope || !Array.isArray(order) || order.length!==scope.count ||
        !Number.isInteger(cursor) || cursor<0 || cursor>=order.length || typeof reverse!=='boolean') return null;
    const ids=new Set(order);
    if (!scope.ids.every(id=>ids.has(id))) return null;
    return {kind:'card',scope,order,cursor,reverse,title:'단어카드',position:cursor+1,total:scope.count,progress:(cursor+1)+' / '+scope.count};
  }
  if (bookmark?.kind==='session' && typeof bookmark.id==='string')
    return sessionTask(store,bookmark.id,bookmark.review===true);
  // Before the first bookmark, use existing records in order of last activity.
  const times=new Map();
  for (const e of Object.values(store.state.events)) {
    if (e.sessionId) times.set(e.sessionId,Math.max(times.get(e.sessionId)||0,Date.parse(e.at)));
  }
  const last=s=>Math.max(Date.parse(s.createdAt),times.get(s.sessionId)||0);
  const sessions=Object.values(store.state.sessions).map(r=>r.snapshot).sort((a,b)=>last(b)-last(a));
  for (const s of sessions) {
    const task=sessionTask(store,s.sessionId);
    if (task) return task;
  }
  return null;
}

/** Optional device-local navigation preference, separate from study backups. */
export function bookmarkPort(storage,key) {
  const name=key+':continue';
  return {
    name,
    read(){try{return JSON.parse(storage.getItem(name));}catch{return null;}},
    write(value){try{storage.setItem(name,JSON.stringify(value));return true;}catch{return false;}},
    clear(){try{storage.removeItem(name);}catch{/* Optional preference. */}}
  };
}
