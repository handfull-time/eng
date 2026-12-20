import {createLoader} from './data-loader.js';
import {bindReading} from './reading.js';
import {channel} from './channel.js';
import {storagePort} from './release.js';
import {openStore} from './storage.js';
import {reviewDate,reviewPlan} from './review.js';
import {bookmarkPort,continuation,restoreScope,scopeLabel,studyStreak} from './continuation.js';

const $=id=>document.getElementById(id);
const loader=createLoader();
let port,bookmark,timer,request,reading;

/** Update the read-only dashboard on return, another tab's write, or local midnight. */
async function refresh() {
  clearTimeout(timer);
  request?.abort();
  request=new AbortController();
  const {signal}=request;
  const now=new Date();
  const midnight=new Date(now.getFullYear(),now.getMonth(),now.getDate()+1);
  timer=setTimeout(refresh,midnight-now+100);
  const main=document.querySelector('main');
  try {
    port=storagePort(channel,localStorage);
    reading??=bindReading(localStorage,port.key);
    bookmark=bookmarkPort(localStorage,port.key);
    const saved=bookmark.read();
    if (!saved && !localStorage.getItem(port.key)) return reset();
    const index=await loader.loadAll(signal);
    if (signal.aborted) return;
    const store=openStore({index,storage:port.storage});
    const task=continuation(store,saved);
    const scope=restoreScope(index,saved?.scope) || task?.scope;
    const streak=studyStreak(store.state.events,now);
    const plan=reviewPlan(store.state,index.all,now);
    if (!scope && !task && !plan.schedule.size && !streak.count) return reset();
    $('last-scope').textContent=task?.kind==='review'?'전체 교재':scope?scopeLabel(index,scope):'영어 단어';
    $('activity').textContent=task?.title || '단어카드';
    $('position').textContent=task?.progress || '마지막 학습 범위';
    $('location').hidden=!task?.total;
    if (task?.total) {
      $('location').max=task.total;
      $('location').value=task.position;
    }
    $('continue').href=task?'./garden.html#continue':'./garden.html#study';
    $('continue').querySelector('.go').textContent=task?'이어서 학습하기':'학습 시작';
    $('streak').textContent=streak.count+'일 연속 학습'+(streak.today?' · 오늘 포함':' · 어제까지');
    $('streak').hidden=!streak.count;
    $('due-count').textContent=plan.due.length+'개';
    $('daily').classList.toggle('due',plan.due.length>0);
    const nextCount=Array.from(plan.schedule.values()).filter(r=>r.due===plan.next).length;
    $('upcoming').textContent=plan.due.length?
      (plan.overdue?'기한 지난 단어 '+plan.overdue+'개 포함':'복습 시작'):
      plan.next?'다음 복습 · '+(plan.next===plan.today+1?'내일':reviewDate(plan.next))+' '+nextCount+'개':'카드에서 복습 추가';
    main.classList.add('personal');
    $('dashboard').hidden=false;
  } catch {
    if (!signal.aborted) reset();
  }
  function reset() {
    main.classList.remove('personal');
    $('dashboard').hidden=$('streak').hidden=true;
  }
}

window.addEventListener('pageshow',refresh);
window.addEventListener('pagehide',()=>{request?.abort();clearTimeout(timer);});
window.addEventListener('storage',event=>{
  if (!event.key || event.key===port?.key || event.key===bookmark?.name) refresh();
});
document.addEventListener('visibilitychange',()=>{if (!document.hidden) refresh();});
