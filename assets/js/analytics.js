import {calendarDay} from './review.js';

const counts=()=>({total:0,first:0,correct:0,skip:0,recovered:0});
function bucket(map,key){
  if(!map.has(key)) map.set(key,counts());
  return map.get(key);
}

/** Aggregate completed questions by local grading date. Match earlier misses even across midnight. */
export function analyze(state,items,today,period=7){
  const words=new Map(items.map(w=>[w.id,w]));
  const days=Array.from({length:period},(_,i)=>({...counts(),day:today-period+1+i,slideCount:0}));
  const quiz=counts(),slides=counts(),parts=new Map(),steps=new Map(),weak=new Map();
  const misses=new Set();
  for(const key of Object.keys(state.events)){
    const i=key.indexOf(':miss:');
    if(i>=0) misses.add(key.slice(0,i));
  }
  for(const [key,e] of Object.entries(state.events)){
    const word=words.get(e.id),session=state.sessions[e.sessionId]?.snapshot;
    if(!word || !session || !['correct','wrong','skip'].includes(e.outcome)) continue;
    const at=new Date(e.at),day=days[calendarDay(at)-days[0].day];
    if(!day) continue;
    const slide=session.mode==='slide',correct=e.outcome==='correct';
    const first=correct && !misses.has(key);
    if(slide && e.outcome!=='skip') day.slideCount++;
    const groups=slide?[slides,bucket(steps,session.step)]:[quiz,day,bucket(parts,word.pos)];
    for(const g of groups){
      if(e.outcome==='skip'){g.skip++;continue;}
      g.total++;
      if(first) g.first++;
      if(correct) g.correct++;
      if(correct && !first) g.recovered++;
    }
    if(!first && e.outcome!=='skip'){
      const record=weak.get(e.id)??{word,count:0,last:0};
      record.count++;
      record.last=Math.max(record.last,+at);
      weak.set(e.id,record);
    }
  }
  const ranked=map=>[...map].filter(([,g])=>g.total)
    .sort(([,a],[,b])=>a.first/a.total-b.first/b.total || b.total-a.total);
  return {days,quiz,slides,parts:ranked(parts),steps:ranked(steps),
    weak:[...weak.values()].sort((a,b)=>b.count-a.count || b.last-a.last).slice(0,10)};
}

/** Upcoming due dates, with overdue items kept separate. */
export function forecast({today,schedule}){
  const days=Array.from({length:7},(_,i)=>({day:today+i,count:0}));
  for(const {due} of schedule.values()) if(days[due-today]) days[due-today].count++;
  return days;
}
