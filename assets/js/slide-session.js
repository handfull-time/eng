import {createSession,plan} from './learning-session.js';
import {makeDays} from './learning-scope.js';
import {rate} from './garden.js';
import {answerSlot,placeAnswer,seededRandom,shuffle} from './random.js';
import {freeze} from './config.js';
import {REVERSE,MIXED} from './slide-course.js';

export const graded = step => (step >= 3 && step <= 6) || step===REVERSE || step===MIXED;

/** Build a fixed snapshot. The current books contain single English words. */
export function startSlide(selection,store,step,random=Math.random) {
  const p=plan(selection,'slide',step);
  if (!p.canStart) return null;
  const order=store.state.settings.random ? shuffle(p.eligible,random) : p.eligible;
  const snapshot=createSession(selection,{mode:'slide',step,order});
  store.saveSession(snapshot);
  return snapshot.sessionId;
}

/** Replay v1 events in snapshot order. A grade and a completed audio barrier are distinct. */
export function slideState(record,events) {
  const s=record.snapshot;
  const history=[], wrong=new Set(), skipped=new Set();
  let correct=0, attempted=0, round=0, queue=s.order, hints=0, failures=0;
  let firstDone=0, phase, current;
  while (true) {
    if (round && !events[s.sessionId+':round:'+round]) {
      phase='review';
      round--;
      break;
    }
    const again=[];
    for (const [i,id] of queue.entries()) {
      const token=s.sessionId+':'+round+':'+id;
      const answer=events[token+':answer']?.outcome;
      const heard=!!(events[token+':heard'] || events[token+':viewed']);
      const skip=!!events[token+':skip'];
      let hintCount=0, failureCount=0;
      while (events[token+':hint:'+hintCount]) hintCount++;
      while (events[token+':failure:'+failureCount]) failureCount++;
      hints+=hintCount;
      failures+=failureCount;
      if (!round && answer) {
        attempted++;
        if (answer==='correct') correct++;
      }
      if (answer==='wrong') wrong.add(id);
      if (skip) skipped.add(id);
      const turn={id,token,round,i,length:queue.length,answer,heard,skip,hintCount,failureCount};
      if (!heard && !skip) {
        current=turn;
        phase=answer?'feedback':graded(s.step)?'answer':'ready';
        break;
      }
      if (heard && answer==='correct') wrong.delete(id);
      if (answer==='wrong') again.push(id);
      if (!round) firstDone++;
      history.push(turn);
    }
    if (current) break;
    if (!again.length) {
      phase=s.count && !wrong.size && !skipped.size ? 'complete':'incomplete';
      break;
    }
    queue=again;
    round++;
  }
  return freeze({snapshot:s,phase,current,history,round,firstDone,correct,attempted,hints,failures,
    initialRate:graded(s.step)?rate(correct,attempted):null,
    unresolved:wrong.size,resolved:record.completed.length,skipped:skipped.size,
    excluded:s.excluded.length,complete:phase==='complete'});
}

/** Immutable event reducer. A duplicate or stale token never advances position. */
export function transition(base,sessionId,token,action,at) {
  const record=base.sessions[sessionId], s=record.snapshot;
  const state=slideState(record,base.events);
  const turn=state.current;
  const review=action==='review';
  if (review ? state.phase!=='review' || token!==sessionId+':round:'+(state.round+1)
    : !turn || turn.token!==token) return null;
  const id=review ? record.retry[0] : turn.id;
  const answer=['correct','wrong'].includes(action);
  if (!review && !answer && !['hint','failure','heard','viewed','skip'].includes(action)) return null;
  const finished=action==='heard' || action==='viewed';
  if (answer && (!graded(s.step) || turn.answer)) return null;
  if (finished && graded(s.step) && !turn.answer) return null;
  if (action==='viewed' && [2,6,7].includes(s.step)) return null;
  if (action==='hint' && (![2,5,MIXED].includes(s.step) || turn.answer)) return null;
  const suffix=answer?'answer':action==='hint'?'hint:'+turn.hintCount:
    action==='failure'?'failure:'+turn.failureCount:action;
  const key=review ? token : token+':'+suffix;
  if (Object.hasOwn(base.events,key)) return null;
  const next=structuredClone(base), r=next.sessions[sessionId];
  next.events[key]={id,sessionId,outcome:answer || action==='skip'?action:'study',at};
  if (!review && !turn.round && (answer || action==='skip' || finished))
    r.position=Math.max(r.position,turn.i+1);
  if (action==='wrong' && !r.retry.includes(id)) r.retry.push(id);
  if (finished && (!graded(s.step) || turn.answer==='correct')) {
    r.retry=r.retry.filter(k=>k!==id);
    if (!r.completed.includes(id)) r.completed.push(id);
  }
  return next;
}

/** Deterministic choices and independently addressable repeated letters. */
export function slideQuestion(index,step,turn) {
  const w=index.item(turn.id), random=seededRandom(turn.token);
  const slot=answerSlot(turn.token.slice(0,turn.token.lastIndexOf(':')),turn.i ?? 0);
  let options=[],tiles=[];
  if (step===3 || step===REVERSE) {
    const days=makeDays(index.book(index.owner(w.id)),turn.size);
    const dayIds=days.find(d=>d.ids.includes(w.id))?.ids;
    const result=index.meaning(w.id,{dayIds,random});
    if (result.reason) return {reason:result.reason};
    options=placeAnswer(w,result.choices,slot).map(o=>({id:o.id,label:step===REVERSE?o.word:o.meaning}));
  }
  if (step===4) {
    if (!/^[a-z]+$/i.test(w.word)) return {reason:'단일 영문 단어만 조합할 수 있습니다.'};
    tiles=shuffle([...w.word].map((letter,id)=>({id,letter})),random);
    if (tiles.map(t=>t.letter).join('')===w.word) tiles.push(tiles.shift());
  }
  if (step===5) {
    const result=index.cloze(w.id);
    if (result.reason) return {reason:result.reason};
    const others=shuffle(result.choices.slice(0,3).map(c=>({id:c.itemId,label:c.form})),random);
    options=placeAnswer({id:w.id,label:result.answer},others,slot);
  }
  return {options,tiles};
}

/** Shuffle formats in balanced groups. Keep the original format on retries and reload. */
export function slideExercise(index,s,turn) {
  let step=s.step, listening=false;
  if (step===MIXED) {
    const formats=[3,REVERSE,4,5,'listening'];
    const i=s.order.indexOf(turn.id);
    const block=shuffle(formats,seededRandom(s.sessionId+':formats:'+Math.floor(i/formats.length)));
    const type=block[i%formats.length];
    listening=type==='listening';
    step=listening?3:type;
    if (step===5 && index.cloze(turn.id).reason) step=4;
    if (step===4 && !/^[a-z]+$/i.test(index.item(turn.id).word))
      step=index.cloze(turn.id).reason?3:5;
    if ((step===3 || step===REVERSE) && index.meaning(turn.id).reason) {
      listening=false;
      step=/^[a-z]+$/i.test(index.item(turn.id).word)?4:5;
    }
  }
  return {step,listening,...slideQuestion(index,step,{...turn,size:s.size})};
}

/** Only the newest attempt for each step counts towards a current scope badge. */
export function sameScope(s,scope) {
  return s.size===scope.size && s.type===scope.type && s.day===scope.day &&
    s.ids.length===scope.ids.length && s.ids.every((id,i)=>id===scope.ids[i]) &&
    s.bookIds.every(id=>s.revisions[id]===scope.revisions[id]);
}

export function slideRecords(store) {
  return Object.values(store.state.sessions).filter(r=>r.snapshot.mode==='slide').reverse()
    .map(r=>({state:slideState(r,store.state.events),check:store.resume(r.snapshot.sessionId)}));
}
