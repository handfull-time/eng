import {createLoader} from './data-loader.js';
import {showEffect,clearEffect} from './quiz-effects.js';
import {createScopeManager,resolveScope,makeDays} from './learning-scope.js';
import {plan} from './learning-session.js';
import {openStore,defaults,validSetting} from './storage.js';
import {exportBackup,previewRestore} from './backup.js';
import {channel} from './channel.js';
import {reviewPlan,reviewDate} from './review.js';
import {storagePort} from './release.js';
import {createSpeech} from './speech.js';
import {createWakeLock} from './wake-lock.js';
import {mountSlides,slideStats} from './slide-view.js';
import {SIZES} from './config.js';
import {modes,posNames,shuffle,statusOf,filterItems,summarize,rate,
  voiceNote,startQuiz,grade,question,score,rejectedChoice} from './garden.js';

const $ = id => document.getElementById(id);
const area={development:'개발',rehearsal:'리허설',production:'운영'}[channel];
let port;
const main = $('main'), drawer = $('drawer'), range = $('scope');
const loader = createLoader(), manager = createScopeManager(loader), audio = createSpeech();
const wake=createWakeLock();
let slideView;
function closeSlides() {slideView?.dispose();slideView=null;}
const pages = ['단어카드','슬라이드','퀴즈','단어장','설정','통계','오늘 복습'];
const pageSize = 20;
let page = 0, store, index, selection, generation = 0, voiceToken = 0, noticeTimer, loadToken = 0;
let deck = [], cursor = 0, flipped = false, translated = false, reverse = false;
let listPage = 0, filters = {}, hidden = true;
let quizId, feedback, hinted = false, quizMode = 'meaning', limit = 10;
const message = {QUOTA:'저장 공간이 부족합니다. 백업 후 공간을 확보하세요.',
  ACCESS:'저장소 접근이 차단됐습니다. 브라우저 설정을 확인하세요.',
  STALE:'다른 탭에서 변경했습니다. 다시 열어 주세요.',
  UNVERIFIED:'쓰기 확인 실패. 다시 적용하지 말고 다른 탭을 닫은 뒤 다시 열어 기록과 이전 상태를 확인하세요.',
  WRITE:'저장에 실패했습니다. 다시 시도해 주세요.',
  INVALID:'데이터 형식을 확인하세요.',JSON:'손상된 JSON입니다.',VERSION:'지원하지 않는 버전입니다.',
  SESSION:'현재 교재와 세션이 다릅니다.',REVISION:'교재 개정이 다릅니다.',POSITION:'진행 위치가 잘못되었습니다.'};
const describe = e => message[e.code] ?? (e.name === 'SecurityError' ? message.ACCESS : e.message);
function el(tag,text,cls) {
  const n = document.createElement(tag);
  if (text != null) n.textContent = text;
  if (cls) n.className = cls;
  return n;
}
function box(cls,...nodes) {const n=el('div',null,cls); n.append(...nodes); return n;}
function row(...nodes) {return box('row',...nodes);}
function note(text) {return el('p',text,'muted');}
function notify(text) {
  clearTimeout(noticeTimer);
  $('notice').textContent = text;
  noticeTimer = setTimeout(()=> $('notice').textContent='',4500);
}
function protect(fn) {
  return async event => {
    try {await fn(event);}
    catch (e) {
      if (['STALE','UNVERIFIED'].includes(e.code)) return fatal(e);
      if (range.open) range.close();
      notify(describe(e));
    }
  };
}
function btn(label,action,cls='',pressed) {
  const n = el('button',label,cls);
  n.type='button';
  if (pressed !== undefined) n.setAttribute('aria-pressed',String(pressed));
  n.onclick = protect(e => {if (n.isConnected && !n.disabled) return action(e);});
  return n;
}
function select(label,options,value,action) {
  const n=el('select');
  n.setAttribute('aria-label',label);
  for (const [k,v] of options) n.add(new Option(v,k));
  n.value = String(value);
  if (action) n.onchange = protect(()=>action(n.value));
  return n;
}
function field(label,input) {const n=el('label',label);n.append(input);return n;}
function check(label,value,action) {
  const c=el('input'); c.type='checkbox'; c.checked=value;
  c.onchange=protect(()=>action(c.checked));
  return field(label,c);
}
function panel(title,...children) {
  if (title) children.unshift(el('h1',title));
  main.append(box('panel',...children));
}
function stop() {clearEffect();voiceToken++;audio.cancel();}
async function play(text,test=false) {
  const ticket=++voiceToken;
  const r=await (test ? audio.test(store.state.settings) : audio.once(text,store.state.settings));
  if (ticket!==voiceToken || r.code==='CANCELLED') return;
  if (!r.ok) notify(r.message+' 다시 듣기 버튼으로 재시도할 수 있어요.');
  else if (test) notify((r.voice?.name ?? '브라우저 기본 음성')+(r.fallback?' · 대체 음성':''));
}
function sound(text,label) {
  const b=btn('',()=>play(text),'sound');
  b.setAttribute('aria-label',label);
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 24 24');
  const path=document.createElementNS(svg.namespaceURI,'path');
  for (const [name,value] of Object.entries({d:'M3 9h4l5-4v14l-5-4H3z M16 8q4 4 0 8 M19 5q7 7 0 14',
    stroke:'currentColor','stroke-width':2,'stroke-linejoin':'round','stroke-linecap':'round',fill:'none'}))
    path.setAttribute(name,value);
  svg.append(path);b.append(svg);
  return b;
}
function fatal(e) {
  ++loadToken; ++generation;closeSlides();stop();manager.cancel();
  store=null;
  drawer.close();range.close();
  $('range').disabled=true;
  $('menu').disabled=true;
  main.replaceChildren();
  panel('학습을 열 수 없습니다',note(describe(e)),note('기록을 자동으로 초기화하지 않습니다.'),
    btn('다시 열기',()=>location.reload(),'primary'));
}
function dialogTitle(dialog,title) {
  const close=btn('×',()=>dialog.close(),'icon');
  close.setAttribute('aria-label','닫기');
  return box('row between',el('h2',title),close);
}
$('menu').onclick=()=>{
  slideView?.pause();stop();
  drawer.replaceChildren(dialogTitle(drawer,'Word Garden'));
  const home=el('a','첫 화면으로','home-link');
  home.href='./index.html';
  drawer.append(home);
  pages.forEach((name,i)=>{
    const b=btn(name,()=>{drawer.close();navigate(i);});
    if (page===i) b.setAttribute('aria-current','page');
    drawer.append(b);
  });
  drawer.append(note(channel==='production'?'운영 기록':area+'용 · 운영 기록과 분리됨'));
  $('menu').setAttribute('aria-expanded','true');
  drawer.showModal();
};
drawer.onclose=()=>$('menu').setAttribute('aria-expanded','false');
function navigate(i) {
  if (!store) return;
  if (quizId && i!==page && store.state.sessions[quizId].position<store.state.sessions[quizId].snapshot.count &&
    !confirm('현재 퀴즈를 나갈까요? 채점한 기록은 저장되며 이어서 풀 수 있습니다.')) return;
  if (i!==page) {quizId=null;feedback=null;hinted=false;}
  page=i;
  render();
  main.focus();
  window.scrollTo(0,0);
}
function render() {
  const focus=document.activeElement;
  const focusLabel=main.contains(focus) && focus.getAttribute('aria-label');
  const oldCard=focus.closest?.('.study');
  const cardButton=oldCard ? [...oldCard.querySelectorAll('button')].indexOf(focus) : -1;
  generation++;closeSlides();stop();
  main.replaceChildren();
  $('title').textContent=pages[page];
  document.title=pages[page]+' · Word Garden';
  const s=selection.scope;
  $('range').textContent=s.type==='all'?'전체 교재':s.type==='ids'?'직접 선택 · '+s.count:
    index.book(s.bookIds[0]).title+' · '+(s.day?s.days[s.day-1].label:'전체');
  $('range').disabled=!!quizId || page===6;
  [card,slides,quiz,list,settings,statistics,reviewHome][page]();
  const target=cardButton>=0 ? main.querySelectorAll('.study button')[cardButton] :
    focusLabel && [...main.querySelectorAll('[aria-label]')].find(n=>n.getAttribute('aria-label')===focusLabel);
  if (target && !target.disabled) target.focus({preventScroll:true});
  else if (focus!==document.body && !focus.isConnected) main.focus({preventScroll:true});
}
function resetDeck() {
  deck=[...selection.scope.ids]; cursor=0;flipped=translated=false;filters={};listPage=0;
}
async function changeScope(input) {
  const token=++loadToken;
  const next=await manager.select(input);
  if (token!==loadToken) return;
  selection=next;resetDeck();render();
}
function scopeDialog() {
  slideView?.pause();stop();
  const s=selection.scope;
  const initial=['all','ids'].includes(s.type)?s.type:s.bookIds[0];
  const custom=new Set(s.ids);
  const detail=el('div');
  let day;
  const book=select('교재',[...index.books.map(b=>[b.bookId,b.title]),['all','전체 교재'],['ids','직접 선택']],initial,draw);
  function draw() {
    detail.replaceChildren();
    if (book.value==='ids') {
      const choices=box('pick');
      const count=note('');
      const refresh=()=>{
        count.textContent=custom.size+'개 선택';
        choices.replaceChildren(...index.all.map(w=>check(index.book(index.owner(w.id)).title+' · '+w.word,
          custom.has(w.id),v=>{if (v) custom.add(w.id);else custom.delete(w.id);count.textContent=custom.size+'개 선택';})));
      };
      refresh();
      detail.append(row(count,btn('선택 해제',()=>{custom.clear();refresh();})),choices);
    } else if (book.value!=='all') {
      const days=makeDays(index.book(book.value),s.size);
      day=select('DAY',[[0,'교재 전체'],...days.map(d=>[d.day,d.label+' · '+d.firstWord+' – '+d.lastWord])],
        book.value===initial ? (s.day??0) : days.length?1:0);
      detail.append(field('학습할 DAY',day));
    }
  }
  draw();
  range.replaceChildren(dialogTitle(range,'학습 범위'),field('교재',book),detail,
    btn('적용',async()=>{
      const value=book.value;
      range.close();
      await changeScope(value==='ids'?{type:'ids',ids:[...custom]}:value==='all'?{type:'all'}:
        {type:+day.value?'day':'book',day:+day.value,bookId:value});
    },'primary'));
  range.showModal();
}
$('range').onclick=scopeDialog;
function star(id,update) {
  const active=!!store.state.progressById[id]?.favorite;
  const b=btn(active?'★':'☆',()=>{store.mark(id,{favorite:!active});update();},'icon star',active);
  b.setAttribute('aria-label','즐겨찾기');
  return b;
}
function move(offset) {
  if (!deck[cursor+offset]) return;
  cursor+=offset;flipped=translated=false;render();
}
function card() {
  const id=deck[cursor],w=index.item(id);
  if (!w) return panel('선택한 단어가 없습니다',btn('학습 범위 변경',scopeDialog));
  const p=store.state.progressById[id];
  const track=el('progress');track.max=deck.length;track.value=cursor+1;
  track.setAttribute('aria-label','카드 위치');
  const english=flipped===reverse;
  const toggle=()=>{flipped=!flipped;render();};
  const face=btn('',toggle,'face');
  face.append(el('span',english?w.word:w.meaning));
  face.dataset.alternate=english?w.meaning:w.word;
  face.lang=english?'en':'ko';
  const ipa=el('p','/'+w.pronunciation+'/','ipa');
  if (reverse && !english) ipa.classList.add('ipa-concealed');
  const reveal=btn(english?'뜻 보기':'영단어 보기',toggle,'link',flipped);
  reveal.setAttribute('aria-label','단어와 뜻 전환');
  const translate=btn(translated?'예문 보기':'해석 보기',()=>{translated=!translated;render();},'link',translated);
  translate.setAttribute('aria-label','예문과 해석 전환');
  const sentence=el('p',translated?w.translation:w.example,'sentence');
  sentence.lang=translated?'ko':'en';
  const body=box('card',
    box('cardtop',star(id,render),el('span',posNames[w.pos],'tag'),sound(w.word,'단어 듣기')),
    face,ipa,
    reveal,
    box('example',box('exampleHead',el('span'),el('strong','EXAMPLE'),sound(w.example,'예문 듣기')),
      sentence,
      translate));
  const prev=btn('← 이전',()=>move(-1)),next=btn('다음 →',()=>move(1),'primary');
  prev.disabled=cursor===0;next.disabled=cursor===deck.length-1;
  function mark(status,label) {
    const active=statusOf(p)===status;
    return btn(label,()=>{store.mark(id,{status:active?null:status,error:false});render();},'',active);
  }
  const shuffleBtn=btn('⇄ 섞기',()=>{deck=shuffle(deck);cursor=0;flipped=translated=false;render();},'link');
  const toolbar=box('track',el('span',index.book(index.owner(id)).title),track,
    el('span',(cursor+1)+' / '+deck.length),shuffleBtn,
    btn(reverse?'한 → 영':'영 → 한',()=>{reverse=!reverse;flipped=translated=false;render();},'link'));
  const today=btn('오늘 복습 · '+currentPlan().due.length+'개',()=>navigate(6));
  toolbar.append(today);
  main.append(box('study',toolbar,
    body,box('controls',prev,mark('review','↻ 복습'),mark('known','✓ 암기 완료'),next)));
}
document.addEventListener('keydown',event=>{
  if (!store || page!==0 || drawer.open || range.open || !deck.length ||
    event.altKey || event.ctrlKey || event.metaKey || event.target.closest?.('input,select')) return;
  if (event.key==='ArrowLeft') move(-1);
  if (event.key==='ArrowRight') move(1);
  if (event.code==='Space' && !event.target.closest?.('button')) {event.preventDefault();flipped=!flipped;render();}
});
function slides() {
  slideView=mountSlides({main,selection,store,audio,wake,openScope:scopeDialog,
    report:e=>['STALE','UNVERIFIED'].includes(e.code)?fatal(e):notify(describe(e))});
}

function list() {
  const query=el('input');query.type='search';query.placeholder='영어 또는 한글 뜻 검색';query.value=filters.query??'';
  query.setAttribute('aria-label','단어 검색');
  const results=el('div');
  function filter(k,v) {filters[k]=v;listPage=0;draw();}
  query.oninput=()=>filter('query',query.value);
  function draw() {
    stop();
    const ids=filterItems(selection,store.state,filters);
    const last=Math.max(0,Math.ceil(ids.length/pageSize)-1);
    listPage=Math.min(last,listPage);
    results.replaceChildren(note(ids.length?'검색 결과 '+ids.length+'개':'검색 결과가 없습니다.'));
    for (const id of ids.slice(listPage*pageSize,(listPage+1)*pageSize)) {
      const w=index.item(id);
      const name=btn(w.word,()=>{cursor=deck.indexOf(id);flipped=translated=false;navigate(0);},'name');
      const label={known:'암기',review:'복습',unknown:''}[statusOf(store.state.progressById[id])];
      name.append(el('small',index.book(index.owner(id)).title+' · '+posNames[w.pos]+' '+label));
      const meaning=hidden?btn('뜻 보기',e=>{e.target.textContent=e.target.textContent==='뜻 보기'?w.meaning:'뜻 보기';},'link'):el('span',w.meaning);
      results.append(box('entry',name,meaning,sound(w.word,w.word+' 듣기'),star(id,draw)));
    }
    if (last) {
      const jump=n=>{listPage+=n;draw();window.scrollTo(0,0);};
      const prev=btn('이전',()=>jump(-1)),next=btn('다음',()=>jump(1));
      prev.disabled=!listPage;next.disabled=listPage===last;
      results.append(box('middle',prev,note((listPage+1)+' / '+(last+1)),next));
    }
  }
  panel('단어장',row(query,select('품사',[['','모든 품사'],...Object.entries(posNames)],filters.pos??'',v=>filter('pos',v)),
    select('상태',[['','전체 상태'],['favorite','즐겨찾기'],['known','암기'],['unknown','미암기'],['review','복습']],filters.flag??'',v=>filter('flag',v)),
    btn('필터 초기화',()=>{filters={};listPage=0;hidden=true;render();})),
    check('뜻 숨기기',hidden,v=>{hidden=v;draw();}),results);
  draw();
}

let cachedState,cachedDay,cachedPlan;
/** Reuse the plan while paging through cards until a write or local midnight. */
function currentPlan() {
  const now=new Date();
  if (cachedState!==store.state || cachedDay!==now.toDateString()) {
    cachedPlan=reviewPlan(store.state,index.all,now);
    cachedState=store.state;
    cachedDay=now.toDateString();
  }
  return cachedPlan;
}
function reviewHome() {
  if (quizId) return quiz();
  $('range').textContent='전체 교재';
  const {due,overdue,next,schedule}=currentPlan();
  const count=Math.min(10,due.length);
  function begin(mode) {
    const ids=currentPlan().due.slice(0,10).map(r=>r.id);
    if (!ids.length) return render();
    const scope=resolveScope(index,{type:'ids',ids,size:selection.scope.size});
    const started=startQuiz({index,scope},store,mode);
    if (!started.id) return notify('보기가 부족합니다. 스펠링으로 복습해 주세요.');
    quizId=started.id;
    render();
  }
  const actions=row();
  if (count) actions.append(btn('뜻 고르기 · '+count+'개',()=>begin('meaning'),'primary'),
    btn('스펠링 · '+count+'개',()=>begin('spelling')));
  panel('오늘 복습',el('h2',due.length?'복습할 단어 '+due.length+'개':'오늘 남은 복습이 없습니다'),
    note('전체 교재 · 기한 지남 '+overdue+'개 · 일정 등록 '+schedule.size+'개'),
    actions,note(next?'다음 예정일 '+reviewDate(next):'단어카드에서 ↻ 복습을 누르거나 슬라이드와 퀴즈로 학습하세요.'),
    note('기한이 지난 단어부터 최대 10개씩 복습합니다. 복습일에 힌트 없이 맞히면 1일, 3일, 7일, 14일, 이후 30일 간격으로 다시 나옵니다. 틀리면 오늘 다시 복습합니다.'),
    btn('단어카드로 이동',()=>navigate(0)));
  main.lastElementChild.classList.add('review-home');
}

function quiz() {
  const canListen=audio.support.tts;
  function launch(parent) {
    const mode=parent?.snapshot.mode ?? quizMode;
    if (mode==='listening' && !canListen) return notify('이 브라우저에서는 듣고 쓰기를 지원하지 않습니다.');
    const started=startQuiz(selection,store,mode,limit,Math.random,parent);
    if (!started.id) return notify(started.preview.total?'유효한 보기 3개를 구성할 수 없습니다.':'학습할 단어가 없습니다.');
    quizId=started.id;feedback=null;hinted=false;render();
  }
  const exit=()=>{quizId=null;feedback=null;hinted=false;render();};
  if (!quizId) {
    const history=el('div');
    let completed=0;
    for (const r of Object.values(store.state.sessions).reverse()) {
      const s=r.snapshot;
      if (!Object.hasOwn(modes,s.mode)) continue;
      const done=r.position===s.count;
      if (done && ++completed>5) continue;
      const check=store.resume(s.sessionId);
      const titles=s.bookIds.map(id=>index.book(id)?.title ?? id);
      const line=note(modes[s.mode]+' · '+titles.join(', ')+(s.day?' · DAY '+s.day:'')+' · '+r.position+' / '+s.count);
      history.append(row(line,check.valid?btn(done?'결과 다시 보기':'이어하기',()=>{quizId=s.sessionId;render();}):
        note('재개 불가 · '+check.issues.map(i=>i.code).join(', ')+' · 기존 기록은 보존됩니다.')));
    }
    const estimate=el('p');
    function refresh() {
      const p=plan(selection,quizMode);
      estimate.textContent='선택 범위 '+p.total+'개 · 출제 가능 '+p.count+'개'+
        (p.excluded.length?' · 보기 부족 '+p.excluded.length+'개 제외':'');
    }
    refresh();
    panel('퀴즈',box('fields',field('유형',select('유형',Object.entries(modes),quizMode,v=>{quizMode=v;refresh();})),
      field('문제 수',select('문제 수',[[5,'5문제'],[10,'10문제'],[20,'20문제'],[Infinity,'범위 전체']],limit,v=>limit=Number(v)))),
      estimate,btn('새 퀴즈 시작',()=>launch(),'primary'),history);
    return;
  }
  const check=store.resume(quizId);
  if (!check.valid) return panel('재개할 수 없습니다',note(check.issues.map(i=>i.code).join(', ')),btn('새로 시작하기',exit));
  const r=check.record,s=r.snapshot,review=quizId.includes('~');
  $('range').textContent=(s.bookIds.length===1 ? index.book(s.bookIds[0]).title : '여러 교재')+
    (s.day?' · DAY '+String(s.day).padStart(2,'0'):' · '+s.count+'개');
  const heading=box('row between',note((review?'오답 복습':page===6?'오늘 복습':'첫 도전')+' · '+modes[s.mode]+' · '+s.count+'문제'),
    btn('저장 후 나가기',exit));
  if (feedback) {
    const {item:w,outcome,given}=feedback;
    const label=outcome==='skip'?'건너뛰었습니다':null;
    const answer=el('strong',w.word+' ');
    answer.append(el('span','/'+w.pronunciation+'/','phonetic'),' · '+w.meaning);
    const {today,schedule}=currentPlan(), due=schedule.get(w.id)?.due;
    panel(label,heading,box('info answer-grid',row(answer,sound(w.word,'단어 듣기')),
      box('example-answer',row(el('p',w.example),sound(w.example,'예문 듣기')),note(w.translation))),
      note(due==null?'':due<=today?'오늘 다시 복습':'다음 복습 · '+reviewDate(due)),
      note((given?'내 답 · '+given:'')+(hinted?' · 힌트 사용':'')),
      btn(r.position===s.count?'결과 보기':'다음 문제',()=>{
        feedback=null;hinted=false;render();
        if (s.count>0 && r.position===s.count && score(r).correct===s.count) showEffect('perfect');
      },'primary'));
    main.lastElementChild.classList.add('result');
    return;
  }
  const q=question(index,r,canListen);
  if (!q) {
    function summary(record) {
      const v=score(record);
      const hints=record.snapshot.order.filter((_,i)=>store.state.events[record.snapshot.sessionId+':'+i+':hint']).length;
      return note(rate(v.correct,v.total)+' · 정답 '+v.correct+' / 채점 '+v.total+
        ' · 힌트 '+hints+' · 건너뜀 '+v.skipped+' · 제외 '+v.excluded+(v.excluded?' (보기 부족)':''));
    }
    const parent=store.state.sessions[quizId.split('~')[0]];
    const nodes=[heading];
    if (review && parent) nodes.push(el('h2','최초 결과'),summary(parent));
    nodes.push(el('h2',review?'복습 결과':'최초 결과'),summary(r));
    if (r.retry.length) {
      nodes.push(el('h2','다시 볼 단어'),box('missed-words',...r.retry.map(id=>note(index.item(id).word+' · '+index.item(id).meaning))),
        btn('오답만 다시 풀기',()=>launch(r),'primary'));
    }
    panel('퀴즈 완료',...nodes,btn(page===6?'오늘 복습으로 돌아가기':'퀴즈 선택',exit));
    main.lastElementChild.classList.add('result','summary');
    return;
  }
  const w=index.item(s.order[r.position]), token=generation;
  hinted=!!store.state.events[q.token+':hint'];
  function submit(value,skip=false) {
    if (token!==generation) return;
    const answer=grade(store,quizId,q.token,value,{skip,hint:hinted,canListen});
    if (!answer) return notify('답을 입력해 주세요.');
    if (answer.outcome==='retry') {
      render();
      showEffect('retry');
      main.querySelector('.choices button:enabled')?.focus({preventScroll:true});
      return;
    }
    feedback=answer;render();
    if (!skip) showEffect(answer.outcome);
  }
  const actions=box('middle');
  const nodes=[heading,note((r.position+1)+' / '+s.count+' · '+modes[q.mode]),
    el('h2',q.prompt,'prompt')];
  if (q.mode==='meaning') actions.append(sound(w.word,'문제 듣기'));
  if (q.mode==='listening') nodes.push(box('middle',sound(w.word,'문제 듣기')));
  if (q.options.length) {
    const rejected=rejectedChoice(store.state.events,q);
    nodes.push(box('choices',...q.options.map(o=>{
      const choice=btn(o.label,()=>submit(o.id));
      if (o.id===rejected) {
        choice.disabled=true;
        choice.classList.add('miss');
        choice.setAttribute('aria-label',o.label+' · 오답');
      }
      return choice;
    })));
  } else {
    const input=el('input');input.placeholder='영어로 입력';input.autocomplete='off';input.spellcheck=false;
    input.setAttribute('autocapitalize','off');input.setAttribute('aria-label','영어로 입력');
    const form=el('form',null,'middle');
    const go=el('button','채점','primary');go.type='submit';
    const hint=note('');
    form.append(input,btn('한 글자 삭제',()=>{input.value=input.value.slice(0,-1);input.focus();}),
      btn('지우기',()=>{input.value='';input.focus();}),go);
    form.onsubmit=protect(e=>{e.preventDefault();submit(input.value);});
    nodes.push(form,hint);
    const hintText=w.word[0]+' ·'.repeat(w.word.length-1)+' ('+w.word.length+'글자)';
    const help=btn('힌트',e=>{
      store.record(q.token+':hint',w.id,'study',quizId);
      hinted=true;e.target.disabled=true;
      hint.textContent=hintText;
    });
    help.disabled=hinted;
    if (hinted) hint.textContent=hintText;
    actions.append(help);
  }
  actions.append(btn('건너뛰기',()=>submit('',true)));
  panel('퀴즈',...nodes,actions);
  main.lastElementChild.classList.add('question');
  if (q.mode==='listening') play(w.word);
}

function download(text,name) {
  const url=URL.createObjectURL(new Blob([text],{type:'application/json'}));
  const a=el('a');a.download=name+'.json';a.href=url;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function backups() {
  const file=el('input');file.type='file';file.accept='.json';file.setAttribute('aria-label','백업 파일');
  const method=select('복원 방법',[['merge','병합'],['replace','교체']],'merge');
  const info=el('div');
  let previewToken=0;
  file.onchange=method.onchange=()=>{previewToken++;info.replaceChildren();};
  const screen=generation;
  async function preview() {
    const key=++previewToken;
    info.replaceChildren();
    if (!file.files[0]) return notify('백업 파일을 선택해 주세요.');
    const text=await file.files[0].text();
    if (screen!==generation || key!==previewToken) return;
    const p=previewRestore(store,text,method.value),v=p.summary;
    info.replaceChildren(note('추가 '+v.added.length+' · 삭제 '+v.removed.length+' · 충돌 '+v.conflicts.length+' · '+v.bytes+' bytes'),
      note(v.conflicts.join(', ')),row(btn('현재 사본 저장',()=>download(p.before,'garden-before')),
        btn(v.mode==='merge'?'병합 적용':'교체 승인',()=>{
          if (v.mode==='replace' && !confirm('현재 '+area+' 기록을 백업 파일로 교체할까요?')) return;
          p.commit({approve:v.mode==='replace'});location.reload();
        },'primary')));
  }
  return box('info',el('h2',area+' 기록 관리'),note('병합 시 현재 기록이 우선합니다. 교체 전 현재 사본을 저장하세요.'),
    row(btn('백업 내보내기',()=>download(exportBackup(store),'garden-backup'))),
    row(file,method,btn('복원 미리보기',preview)),info,
    btn(area+' 기록 초기화',()=>{
      if (confirm(area+' 학습 기록과 설정을 초기화할까요?')) {
        store.reset({approve:true});location.reload();
      }
    }));
}
const fonts=[['garden','기본 · Pretendard + Lexend'],['simple','Pretendard'],['system','기기 기본 글꼴']];
let settingsTab=0;

/** Keep the device preference separate from versioned study backups. */
function applyFont(value) {
  document.body.dataset.font=fonts.some(([key])=>key===value)?value:'garden';
}

/** Activate a labelled settings panel and support keyboard tab navigation. */
function settingsTabs(groups) {
  const tabs=box('settings-tabs');
  tabs.setAttribute('role','tablist');
  tabs.setAttribute('aria-label','설정 분류');
  function activate(i,focus=true) {
    settingsTab=i;
    groups.forEach(([,content],j)=>{
      content.hidden=i!==j;
      tabs.children[j].tabIndex=i===j?0:-1;
      tabs.children[j].setAttribute('aria-selected',String(i===j));
    });
    if (focus) tabs.children[i].focus();
  }
  groups.forEach(([name,content],i)=>{
    const tab=btn(name,()=>activate(i));
    tab.id='tab-'+i;
    content.id='settings-'+i;
    tab.setAttribute('role','tab');
    tab.setAttribute('aria-controls',content.id);
    content.setAttribute('role','tabpanel');
    content.setAttribute('aria-labelledby',tab.id);
    tab.onkeydown=e=>{
      const target={ArrowLeft:i-1,ArrowRight:i+1,Home:0,End:groups.length-1}[e.key];
      if (!Number.isInteger(target)) return;
      e.preventDefault();
      activate((target+groups.length)%groups.length);
    };
    tabs.append(tab);
  });
  activate(settingsTab,false);
  panel('설정',tabs,...groups.map(([,content])=>content));
  main.lastElementChild.classList.add('settings');
}
function settings() {
  const s=store.state.settings;
  async function save(key,v) {
    if (!validSetting(key,v)) throw Error('설정값을 확인해 주세요.');
    store.configure({[key]:v});
    if (key==='size') {selection=await manager.setSize(v);resetDeck();}
    render();
  }
  const voice=select('음성',[],s.voiceURI,v=>save('voiceURI',v));
  voice.id='voice';
  const info=note('');info.id='voiceInfo';
  function numbers(key,label,values,unit='') {
    return field(label,select(label,values.map(v=>[v,v+unit]),s[key],v=>save(key,+v)));
  }
  const five=[1,2,3,4,5];
  const font=select('글꼴',fonts,document.body.dataset.font,value=>{
    localStorage.setItem(port.key+':font',value);
    applyFont(value);
  });
  const sample=index.all[0];
  settingsTabs([
    ['학습',box('config',box('fields',numbers('size','DAY 단어 수',SIZES,'개'),field('글꼴',font)),
      box('info sample',el('strong',sample?.word),el('span',sample?.pronunciation?'/'+sample.pronunciation+'/':'','phonetic'),el('span',sample?.meaning)),
      btn('교재 및 학습 범위',scopeDialog))],
    ['음성',box('config',box('fields',
      field('영어 억양',select('영어 억양',[['en-US','미국 영어'],['en-GB','영국 영어']],s.accent,v=>save('accent',v))),
      field('영어 음성',voice),numbers('speed','재생 속도',[.6,.7,.8,.9,1,1.1,1.2],'×')),
      info,btn('음성 테스트',()=>play('',true)))],
    ['슬라이드 설정',box('config',box('fields',numbers('repeat','반복 횟수',five,'회'),
      numbers('gap','재생 간격',Array.from({length:19},(_,i)=>(i+2)/10),'초'),
      numbers('hint','뜻 표시 시간',five,'초'),check('자동 재생',s.autoPlay,v=>save('autoPlay',v)),
      check('무작위 학습 순서',s.random,v=>save('random',v))),
      note('음성 설정은 다음 재생부터, 순서 변경은 새 단계부터 적용됩니다. 자동 재생을 끄면 직접 듣고 다음을 누르세요.'))],
    ['기록',backups()]
  ]);
  updateVoices(audio.status().voices);
}
function updateVoices(voices) {
  if (!$('voice')) return;
  const s=store.state.settings,select=$('voice');
  select.replaceChildren(new Option('자동 선택',''),...voices.map(v=>new Option(v.name+' · '+v.lang,v.voiceURI)));
  if (s.voiceURI && !voices.some(v=>v.voiceURI===s.voiceURI)) select.add(new Option('저장된 음성 없음',s.voiceURI));
  select.value=s.voiceURI;
  $('voiceInfo').textContent=voiceNote(voices,s);
}
let voiceList;
audio.subscribe(({voices,state})=>{
  main.classList.toggle('speaking',state==='speaking');
  if (voices!==voiceList) {voiceList=voices;updateVoices(voices);}
});

function statistics() {
  function group(label,ids) {
    const v=summarize(ids,store.state);
    const chart=box('distribution');
    chart.setAttribute('aria-hidden','true');
    for (const key of ['known','review','unknown']) {
      const bar=el('span',null,key);
      bar.style.flexGrow=String(v[key]);
      chart.append(bar);
    }
    const n=box('info metrics',el('h2',label+' · '+v.total+'개'),chart,
      box('legend',el('span','암기 '+v.known,'known'),el('span','복습 '+v.review,'review'),el('span','미분류 '+v.unknown,'unknown')),
      el('p','즐겨찾기 '+v.favorite+' · 건너뜀 '+v.skip),
      el('p','퀴즈 정답률 '+rate(v.correct,v.correct+v.wrong)+' · '+v.correct+' / '+(v.correct+v.wrong)));
    return n;
  }
  function bookStats(b) {
    const detail=el('details');
    detail.append(el('summary','DAY별 통계 보기'));
    detail.ontoggle=()=>{
      if (detail.open && detail.childElementCount===1)
        detail.append(...makeDays(b,store.state.settings.size).map(d=>group(d.label,d.ids)));
    };
    const n=group(b.title,b.words.map(w=>w.id));
    n.append(detail);
    return n;
  }
  panel('통계',box('stats-grid',group('현재 범위',selection.scope.ids),group('전체',index.all.map(w=>w.id)),
    ...index.books.map(bookStats)),
    slideStats(store));
}

window.addEventListener('storage',e=>{
  if (store && (e.key===port.key || e.key===null)) {
    try {if (store.stale()) fatal({code:'STALE'});}
    catch (error) {fatal(error);}
  }
});
window.addEventListener('pagehide',e=>{
  slideView?.pause();stop();
  if (!e.persisted) {closeSlides();wake.dispose();audio.dispose();}
});
async function init() {
  $('menu').disabled=true;
  try {
    const books=await loader.list();
    index=await loader.loadAll();
    port=storagePort(channel,window.localStorage);
    applyFont(localStorage.getItem(port.key+':font'));
    store=openStore({storage:port.storage,index});
    await changeScope({bookId:books[0].id,size:store.state.settings.size});
    $('menu').disabled=false;
  } catch (error) {fatal(error);}
}
init();
