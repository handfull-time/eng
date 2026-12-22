import {createLoader} from './data-loader.js';
import {gestures} from './gestures.js';
import {bindReading,readingOptions} from './reading.js';
import {analyze,forecast} from './analytics.js';
import {stageTitle} from './slide-course.js';
import {autoSettings,canAdvance,createAdvance,delays} from './auto-study.js';
import {showEffect,clearEffect} from './quiz-effects.js';
import {effectLevels,effectSettings,milestone,pace,quizCombo,verdictText} from './feedback.js';
import {playChime,stopChime} from './chime.js';
import {createScopeManager,resolveScope,makeDays} from './learning-scope.js';
import {plan} from './learning-session.js';
import {openStore,defaults,validSetting} from './storage.js';
import {BACKUP_VERSION,backupGuard,exportBackup,previewRestore} from './backup.js';
import {channel} from './channel.js';
import {calendarDay,reviewPlan,reviewDate,plantGarden,growthStages} from './review.js';
import {bookmarkPort,continuation,scopeInfo,restoreScope,studyStreak} from './continuation.js';
import {storagePort} from './release.js';
import {createSpeech} from './speech.js';
import {createWakeLock} from './wake-lock.js';
import {mountSlides,slideStats} from './slide-view.js';
import {SIZES} from './config.js';
import {modes,posNames,shuffle,statusOf,filterItems,summarize,rate,
  voiceNote,startQuiz,grade,question,score,rejectedChoice} from './garden.js';

const $ = id => document.getElementById(id);
const area={development:'개발',rehearsal:'리허설',production:'운영'}[channel];
let port,reading,guard;
let bookmarks,slideResume;
let automatic=autoSettings(),effects=effectSettings(),advance,lastCard;
const main = $('main'), drawer = $('drawer'), range = $('scope'), help = $('help');
const loader = createLoader(), manager = createScopeManager(loader), audio = createSpeech();
const wake=createWakeLock();
let slideView;
let studyMode='normal',continuous=false;
const modesControl=select('학습 모드',[['normal','일반'],['silent','무음'],['listen','듣기']],studyMode,changeMode);
modesControl.id='study-mode';
modesControl.disabled=true;
$('range').before(modesControl);

/** Listening starts a continuous slide. Never overwrite the user's automatic settings. */
function changeMode(value){
  modesControl.value=studyMode;
  if(!store || value===studyMode || !['normal','silent','listen'].includes(value)) return;
  if(value==='listen'){
    if(!audio.support.tts) return notify('음성을 지원하지 않습니다. 무음 모드로 학습하거나 Chrome에서 다시 시도하세요.');
    if(quizId && store.state.sessions[quizId].position<store.state.sessions[quizId].snapshot.count &&
      !confirm('현재 퀴즈를 저장하고 선택 범위의 연속 듣기를 시작할까요?')) return;
    quizId=null;feedback=null;hinted=false;
    page=1;continuous=true;
  }else if(page===1){
    const id=slideView?.current();
    if(studyMode!=='listen' || store.state.sessions[id]?.snapshot.step!==7) slideResume=id;
  }
  studyMode=value;
  modesControl.value=value;
  try{localStorage.setItem(port.key+':silent',String(value==='silent'));}catch{notify('현재 화면에만 적용합니다.');}
  render();
  if(value==='silent') notify('무음 · 듣기와 말하기를 생략합니다. 슬라이드는 직접 넘겨 주세요.');
  if(value==='listen') window.scrollTo(0,0);
}
function closeSlides() {slideView?.dispose();slideView=null;}
const pages = ['단어카드','슬라이드','퀴즈','단어장','설정','통계','오늘 복습','단어 정원'];
const pageSize = 20;
let page = 0, store, index, selection, generation = 0, voiceToken = 0, noticeTimer, loadToken = 0;
let deck = [], cursor = 0, flipped = false, translated = false, reverse = false;
let listPage = 0, filters = {}, hidden = true;
let quizId, feedback, hinted = false, quizMode = 'meaning', limit = 10;
const message = {QUOTA:'저장 공간이 부족합니다. 백업 후 공간을 확보하세요.',
  COPY:'백업 정보를 저장하지 못했습니다. 학습 기록은 변경하지 않았습니다.',
  DIFFERENT:'현재 기록과 다른 파일입니다. 최근 기록을 다시 내보내거나 복원 미리보기로 내용을 확인하세요.',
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
function stop() {
  advance?.dispose();advance=null;
  clearEffect();voiceToken++;audio.cancel();
}
/**
 * 효과음을 낼 수 있는 설정인지 확인한다.
 * @returns {boolean} 효과음 사용 여부
 */
function soundEnabled() {
  return effects.sound && studyMode!=='silent';
}
/**
 * 정답과 오답의 효과음을 낸다. 무음 모드와 효과음 끄기에서는 생략한다.
 * @param {boolean} correct 정답 여부
 * @param {{count:number,gained:boolean}} value 콤보 상태
 */
function gradeSound(correct,value) {
  if (!soundEnabled()) return;
  playChime(correct,value);
}
/**
 * 정답일 때 콤보에 맞는 화면 효과를 낸다. 오답은 띠와 보기 표시로만 알린다.
 * @param {boolean} correct 정답 여부
 * @param {{count:number,gained:boolean}} value 콤보 상태
 */
function gradeEffect(correct,value) {
  if (!correct) return;
  showEffect(milestone(value) ?? 'correct',{level:effects.level,count:value.count});
}
/** 효과 세기에 따라 채점 표시의 움직임을 CSS에 알린다. */
function applyEffects() {
  document.body.dataset.effects=effects.level;
}
/** Manual playback, a menu or a hidden page must never skip the explanation. */
function pauseAdvance() {
  advance?.pause();
  voiceToken++;audio.cancel();
}
async function play(text,test=false) {
  if(studyMode==='silent'){notify('무음 모드입니다. 일반 모드에서 들을 수 있어요.');return false;}
  const ticket=++voiceToken;
  const r=await (test ? audio.test(store.state.settings) : audio.once(text,store.state.settings));
  if (ticket!==voiceToken || r.code==='CANCELLED') return;
  if (!r.ok) notify(r.message+' 다시 듣기 버튼으로 재시도할 수 있어요.');
  else if (test) notify((r.voice?.name ?? '브라우저 기본 음성')+(r.fallback?' · 대체 음성':''));
  return r.ok;
}
function sound(text,label) {
  const b=btn('',()=>{advance?.pause();return play(text);},'sound');
  b.disabled=studyMode==='silent';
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
  drawer.close();range.close();help.close();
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
/**
 * 메뉴 한 칸을 만든다. 현재 화면에만 선택 표시를 한다.
 * @param {number} i pages의 순번
 * @param {string} [badge] 이름 옆에 붙는 짧은 알림
 * @param {() => void} [before] 이동 직전에 할 일
 * @returns {HTMLButtonElement} 메뉴 버튼
 */
function menuItem(i,badge='',before=()=>{}) {
  const item=btn(pages[i],()=>{drawer.close();before();navigate(i);});
  if (page===i) item.setAttribute('aria-current','page');
  if (badge) {
    item.dataset.badge=badge;
    item.setAttribute('aria-label',pages[i]+' · '+badge);
  }
  return item;
}
/**
 * 제목이 있는 메뉴 묶음을 만든다.
 * @param {string} title 묶음 제목
 * @param {HTMLElement[]} items 메뉴 버튼
 * @returns {HTMLElement} 묶음
 */
function menuGroup(title,items) {
  const group=box('menu-group',el('h3',title),...items);
  group.setAttribute('role','group');
  group.setAttribute('aria-label',title);
  return group;
}
/** 메뉴를 밀어내지 않도록 사용 안내를 별도 창으로 연다. */
function openHelp() {
  const tips=[['단어카드','좌우로 밀어 넘기고, 단어와 예문을 눌러 뜻과 해석을 보세요. 길게 누르면 발음을 들어요.'],
    ['퀴즈','채점 후 왼쪽으로 밀어 넘겨요.'],
    ['듣기 모드','선택한 범위를 이어서 들려줍니다.'],
    ['무음 모드','소리와 말하기를 생략합니다. 다시 열어도 유지됩니다.']];
  drawer.close();
  help.replaceChildren(dialogTitle(help,'사용 안내'),
    ...tips.map(([title,text])=>box('help-item',el('strong',title),note(text))));
  help.showModal();
}
$('menu').onclick=()=>{
  slideView?.pause();clearEffect();pauseAdvance();
  const due=currentPlan().due.length;
  const backup=guard.status();
  const badges={6:due?due+'개':'',4:backup.pending?'저장 확인':backup.due?'백업 권장':''};
  const home=el('a','첫 화면','home-link');
  home.href='./index.html';
  const setting=menuItem(4,badges[4],()=>{if (badges[4]) settingsTab=4;});
  drawer.replaceChildren(dialogTitle(drawer,'Word Garden'),
    menuGroup('학습하기',[0,1,2,6].map(i=>menuItem(i,badges[i]))),
    menuGroup('내 단어',[3,7,5].map(i=>menuItem(i))),
    box('menu-footer',home,setting,btn('사용 안내',openHelp)));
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
  if (page!==0) lastCard=null;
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
  [card,slides,quiz,list,settings,statistics,reviewHome,garden][page]();
  const target=cardButton>=0 ? main.querySelectorAll('.study button')[cardButton] :
    focusLabel && [...main.querySelectorAll('[aria-label]')].find(n=>n.getAttribute('aria-label')===focusLabel);
  if (target && !target.disabled) target.focus({preventScroll:true});
  else if (focus!==document.body && !focus.isConnected) main.focus({preventScroll:true});
}
function resetDeck() {
  lastCard=null;
  deck=[...selection.scope.ids]; cursor=0;flipped=translated=false;filters={};listPage=0;
}
async function changeScope(input) {
  const token=++loadToken;
  const next=await manager.select(input);
  if (token!==loadToken) return;
  selection=next;resetDeck();rememberCard();render();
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
/** Track each studied card once per local day without affecting grades. */
function rememberCard(studied=false) {
  if (!deck[cursor]) return;
  if (studied) {
    const key='card-day:'+calendarDay(new Date())+':'+deck[cursor];
    if (!store.state.events[key]) store.record(key,deck[cursor],'study');
  }
  if (!bookmarks.write({kind:'card',scope:scopeInfo(selection.scope),order:deck,cursor,reverse}))
    notify('카드 위치를 저장하지 못했습니다. 기기 저장 공간을 확인하세요.');
}
function rememberSession(id,review=false) {
  bookmarks.write({kind:'session',id,review,scope:scopeInfo(selection.scope)});
}
function move(offset) {
  if (!deck[cursor+offset]) return;
  cursor+=offset;flipped=translated=false;rememberCard(true);render();
}
function card() {
  const id=deck[cursor],w=index.item(id);
  if (!w) return panel('선택한 단어가 없습니다',btn('학습 범위 변경',scopeDialog));
  const p=store.state.progressById[id];
  const track=el('progress');track.max=deck.length;track.value=cursor+1;
  track.setAttribute('aria-label','카드 위치');
  const english=flipped===reverse;
  const toggle=()=>{flipped=!flipped;rememberCard(true);render();};
  const face=btn('',toggle,'face');
  face.append(el('span',english?w.word:w.meaning));
  face.dataset.alternate=english?w.meaning:w.word;
  face.lang=english?'en':'ko';
  const ipa=el('p','/'+w.pronunciation+'/','ipa');
  if (reverse && !english) ipa.classList.add('ipa-concealed');
  const reveal=btn(english?'뜻 보기':'영단어 보기',toggle,'link',flipped);
  reveal.setAttribute('aria-label','단어와 뜻 전환');
  const translate=btn(translated?'예문 보기':'해석 보기',()=>{translated=!translated;rememberCard(true);render();},'link',translated);
  translate.setAttribute('aria-label','예문과 해석 전환');
  const sentence=el('p',translated?w.translation:w.example,'sentence');
  sentence.setAttribute('role','button');
  sentence.tabIndex=0;
  sentence.onclick=()=>translate.click();
  sentence.onkeydown=e=>{
    if(e.key==='Enter' || e.key===' '){e.preventDefault();e.stopPropagation();translate.click();}
  };
  sentence.lang=translated?'ko':'en';
  const body=box('card',
    box('cardtop',star(id,render),el('span',posNames[w.pos],'tag'),sound(w.word,'단어 듣기')),
    face,ipa,
    reveal,
    box('example',box('exampleHead',el('span'),el('strong','EXAMPLE'),sound(w.example,'예문 듣기')),
      sentence,
      translate));
  const prev=btn('← 이전',()=>move(-1));
  const last=cursor===deck.length-1;
  const next=btn(last?'완료':'다음 →',()=>last?navigate(1):move(1),'primary');
  prev.disabled=cursor===0;
  function mark(status,label) {
    const active=statusOf(p)===status;
    return btn(label,()=>{store.mark(id,{status:active?null:status,error:false});rememberCard(true);render();},'mark-'+status,active);
  }
  const shuffleBtn=btn('⇄ 섞기',()=>{deck=shuffle(deck);cursor=0;flipped=translated=false;rememberCard();render();},'link');
  const toolbar=box('track',el('span',index.book(index.owner(id)).title),track,
    el('span',(cursor+1)+' / '+deck.length),shuffleBtn,
    btn(reverse?'한 → 영':'영 → 한',()=>{reverse=!reverse;flipped=translated=false;rememberCard();render();},'link'));
  const due=currentPlan().due.length;
  const today=btn('오늘 복습 · '+due+'개',()=>navigate(6),due?'review-due':'');
  toolbar.append(today);
  main.append(box('study',toolbar,
    body,box('controls',prev,mark('review','↻ 복습'),mark('known','✓ 암기 완료'),next)));
  gestures(body,{move:delta=>(delta>0?next:prev).click(),
    hold:target=>play(target.closest('.sentence')?w.example:w.word)});
  const read=studyMode!=='silent' && (automatic.readCard || studyMode==='listen') && english && lastCard!==id;
  lastCard=english?id:null;
  if (read && !document.hidden && !drawer.open && !range.open && !help.open) play(w.word);
}
document.addEventListener('keydown',event=>{
  if (!store || page!==0 || drawer.open || range.open || help.open || !deck.length ||
    event.altKey || event.ctrlKey || event.metaKey || event.target.closest?.('input,select')) return;
  if (event.key==='ArrowLeft') move(-1);
  if (event.key==='ArrowRight' && !event.repeat) main.querySelector('.controls .primary')?.click();
  if (event.code==='Space' && !event.target.closest?.('button')) {event.preventDefault();flipped=!flipped;render();}
});
function slides() {
  const resumeId=slideResume;
  slideResume=null;
  const autoStart=continuous;
  continuous=false;
  slideView=mountSlides({main,selection,store,audio,wake,mode:studyMode,continuous:autoStart,resumeId,onLaunch:rememberSession,
    showCombo:()=>effects.level!=='off',
    willSound:soundEnabled,
    onGrade(correct,value){gradeSound(correct,value);gradeEffect(correct,value);},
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
      const name=btn(w.word,()=>{cursor=deck.indexOf(id);flipped=translated=false;rememberCard(true);navigate(0);},'name');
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
    rememberSession(quizId,true);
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

/** Start only after the feedback panel exists. Keep its manual button usable. */
function presentAnswer(heading,next) {
  const firstDisplay=!feedback.presented;
  feedback.presented=true;
  const speak=firstDisplay && studyMode!=='silent' && (automatic.readAnswer || studyMode==='listen') && feedback.outcome==='correct' && !document.hidden;
  if (!canAdvance(feedback,studyMode==='listen'?{...automatic,advance:true}:automatic)) {
    if (speak) play(feedback.item.word);
    return;
  }
  const toggle=btn('',()=>{
    if (!advance) return;
    if (advance.paused) {
      voiceToken++;audio.cancel();
      advance.start();
    } else pauseAdvance();
  },'auto-toggle');
  heading.replaceChild(toggle,heading.firstElementChild);
  advance=createAdvance({
    seconds:automatic.seconds,
    update(state,left) {
      toggle.textContent=state==='paused'?'자동 진행 시작':
        state==='speaking'?'발음 중 · 일시정지':left+'초 후 이동 · 일시정지';
    },
    next() {
      if (!document.hidden && !drawer.open && next.isConnected) next.click();
    }
  });
  if (!firstDisplay || document.hidden || drawer.open) advance.pause();
  else advance.start(speak?()=>play(feedback.item.word):null);
}

function quiz() {
  const canListen=audio.support.tts;
  function launch(parent) {
    const mode=parent?.snapshot.mode ?? quizMode;
    if (mode==='listening' && !canListen) return notify('이 브라우저에서는 듣고 쓰기를 지원하지 않습니다.');
    const started=startQuiz(selection,store,mode,limit,Math.random,parent);
    if (!started.id) return notify(started.preview.total?'유효한 보기 3개를 구성할 수 없습니다.':'학습할 단어가 없습니다.');
    quizId=started.id;rememberSession(quizId,page===6);feedback=null;hinted=false;render();
  }
  const exit=()=>{quizId=null;feedback=null;hinted=false;render();};
  if (!quizId) {
    if(studyMode==='silent' && quizMode==='listening') quizMode='spelling';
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
      history.append(row(line,check.valid?btn(done?'결과 다시 보기':'이어하기',()=>{quizId=s.sessionId;if(!done)rememberSession(quizId);render();}):
        note('다시 시작 불가 · '+check.issues.map(i=>i.code).join(', ')+' · 기존 기록은 보존됩니다.')));
    }
    const estimate=el('p');
    function refresh() {
      const p=plan(selection,quizMode);
      estimate.textContent='선택 범위 '+p.total+'개 · 출제 가능 '+p.count+'개'+
        (p.excluded.length?' · 보기 부족 '+p.excluded.length+'개 제외':'');
    }
    refresh();
    panel('퀴즈',box('fields',field('유형',select('유형',Object.entries(modes).filter(([k])=>studyMode!=='silent' || k!=='listening'),quizMode,v=>{quizMode=v;refresh();})),
      field('문제 수',select('문제 수',[[5,'5문제'],[10,'10문제'],[20,'20문제'],[Infinity,'범위 전체']],limit,v=>limit=Number(v)))),
      estimate,btn('새 퀴즈 시작',()=>launch(),'primary'),history);
    return;
  }
  const check=store.resume(quizId);
  if (!check.valid) return panel('다시 시작 할 수 없습니다',note(check.issues.map(i=>i.code).join(', ')),btn('새로 시작하기',exit));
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
    const next=btn(r.position===s.count?'결과 보기':'다음 문제',()=>{
      feedback=null;hinted=false;render();
      if (s.count>0 && r.position===s.count && score(r).correct===s.count) showEffect('perfect',{level:effects.level});
    },'primary');
    const verdict=el('p',outcome==='skip'?'':verdictText(outcome,feedback.solution,
      effects.level==='off'?0:quizCombo(r,store.state.events).count),'verdict '+outcome);
    verdict.hidden=outcome==='skip';
    verdict.setAttribute('role','status');
    panel(label,heading,box('info answer-grid',row(answer,sound(w.word,'단어 듣기')),
      box('example-answer',row(el('p',w.example),sound(w.example,'예문 듣기')),note(w.translation))),
      verdict,note(due==null?'':due<=today?'오늘 다시 복습':'다음 복습 · '+reviewDate(due)),
      note((given?'내 답 · '+given:'')+(hinted?' · 힌트 사용':'')),next);
    main.lastElementChild.classList.add('result');
    gestures(main.lastElementChild,{move:d=>{if(d>0) next.click();},hold:target=>{
      advance?.pause();play(target.closest('.example-answer')?w.example:w.word);
    }});
    presentAnswer(heading,next);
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
    const nodes=[heading.firstElementChild];
    if (review && parent) nodes.push(el('h2','최초 결과'),summary(parent));
    if (review) nodes.push(el('h2','복습 결과'));
    nodes.push(summary(r));
    if (r.retry.length) {
      nodes.push(el('h2','다시 풀어 물을 줘요'),box('missed-words',...r.retry.map(id=>note(index.item(id).word+' · '+index.item(id).meaning))),
        btn('오답만 다시 풀기',()=>launch(r),'primary'));
    }
    panel(!r.retry.length && r.completed.length?'퀴즈 완료 · 정원을 가꿨어요!':'퀴즈 완료',...nodes,btn(page===6?'오늘 복습으로 돌아가기':'퀴즈 선택',exit));
    main.lastElementChild.classList.add('result','summary');
    return;
  }
  const w=index.item(s.order[r.position]), token=generation;
  hinted=!!store.state.events[q.token+':hint'];
  function submit(value,skip=false) {
    if (token!==generation || feedback) return;
    const answer=grade(store,quizId,q.token,value,{skip,hint:hinted,canListen});
    if (!answer) return notify('답을 입력해 주세요.');
    if (answer.outcome==='retry') {
      render();
      gradeSound(false);
      if (effects.level==='off') notify('오답입니다. 한 번 더 선택하세요.');
      else showEffect('retry',{level:effects.level});
      main.querySelector('.choices button:enabled')?.focus({preventScroll:true});
      return;
    }
    feedback={...answer,assisted:hinted || !!rejectedChoice(store.state.events,q),
      solution:q.mode==='meaning'?w.meaning:w.word};
    if (skip) return render();
    const correct=answer.outcome==='correct';
    const chain=quizCombo(store.state.sessions[quizId],store.state.events);
    markAnswer(value,correct);
    voiceToken++;audio.cancel();
    gradeSound(correct,chain);
    setTimeout(()=>{
      if (token!==generation) return;
      render();
      if (!drawer.open && !document.hidden) gradeEffect(correct,chain);
    },pace.mark);
  }
  /**
   * 설명으로 넘어가기 전에 고른 보기나 입력칸에 결과를 표시한다.
   * @param {string} value 고른 보기 ID 또는 입력값
   * @param {boolean} correct 정답 여부
   */
  function markAnswer(value,correct) {
    const screen=main.querySelector('.question');
    screen.classList.add('fresh');
    for (const control of screen.querySelectorAll('.choices button,form button,form input,.middle button')) control.disabled=true;
    if (!q.options.length) {
      screen.querySelector('form input').classList.add(correct?'solution':'miss');
      return;
    }
    [...screen.querySelectorAll('.choices button')].forEach((choice,i)=>{
      const id=q.options[i].id;
      if (id===w.id) choice.classList.add('solution');
      else if (id===value) choice.classList.add('miss');
    });
  }
  const actions=box('middle');
  const visual=q.mode==='listening' && studyMode==='silent';
  const nodes=[heading,note((r.position+1)+' / '+s.count+' · '+(visual?'무음 · 뜻 보고 쓰기':modes[q.mode])),
    el('h2',visual?w.meaning:q.prompt,'prompt')];
  if (q.mode==='meaning') actions.append(sound(w.word,'문제 듣기'));
  if (q.mode==='listening' && !visual) nodes.push(box('middle',sound(w.word,'문제 듣기')));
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
  if(q.mode==='meaning') gestures(main.lastElementChild,{hold:()=>play(w.word)});
  if (q.mode==='listening' && !visual) play(w.word);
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
  const summary=note('');
  summary.setAttribute('role','status');
  const date=value=>new Date(value).toLocaleString('ko-KR',{dateStyle:'medium',timeStyle:'short'});
  function refresh(){
    const {last,pending,due}=guard.status();
    summary.textContent='마지막 확인 백업 · '+(last?date(last):'없음')+
      (pending?' · 저장 미확인 · 내려받은 파일을 선택하고 파일 확인을 누르세요.':due?' · 백업을 권장합니다.':'');
  }
  refresh();
  function send(text){
    download(text,'garden-backup-'+new Date().toISOString().replace(/[:.]/g,'-'));
    guard.requested(text);
    refresh();
  }
  async function preview(verify=false,local=false) {
    const key=++previewToken;
    info.replaceChildren();
    if (!local && !file.files[0]) return notify('백업 파일을 선택해 주세요.');
    const text=local?guard.recovery():await file.files[0].text();
    if (screen!==generation || key!==previewToken) return;
    if(verify){
      guard.verify(text);
      refresh();
      return notify('백업 파일과 현재 학습 기록이 일치합니다.');
    }
    const p=previewRestore(store,text,method.value),v=p.summary;
    info.replaceChildren(note((local?'기기 사본':'선택 파일')+' · '+date(v.exportedAt)+' · 데이터 v'+v.dataVersion+' · 백업 v'+v.backupVersion+(v.appVersion?' · 앱 v'+v.appVersion:'')),
      note('추가 '+v.added.length+' · 삭제 '+v.removed.length+' · 충돌 '+v.conflicts.length+' · '+v.bytes+' bytes'),
      note(v.conflicts.join(', ')),row(btn('현재 사본 저장',()=>send(p.before)),
        btn(v.mode==='merge'?'병합 적용':'교체 승인',()=>{
          if(v.mode==='replace'){
            if(!confirm('현재 '+area+' 기록을 기기에 보관하고 선택한 기록으로 교체할까요? 이전 기기 사본은 덮어씁니다.')) return;
            guard.protect();
          }
          p.commit({approve:v.mode==='replace'});bookmarks.clear();location.reload();
        },v.mode==='replace'?'danger':'primary')));
  }
  const guide=el('details');
  guide.append(el('summary','기기 이전 및 백업 안내 · 데이터 v'+store.state.schemaVersion+' / 백업 v'+BACKUP_VERSION),
    note('1. 기존 기기에서 백업을 내보내고 저장한 JSON 파일을 선택해 파일 확인을 누르세요.'),
    note('2. 파일을 새 기기로 옮겨 설정 → 기록에서 선택하고 복원 미리보기를 누르세요.'),
    note('3. 병합은 현재 기록을 우선하고 교체는 파일의 기록을 적용합니다. 복원 후 통계와 복습 일정을 확인하세요.'),
    note('글꼴·화면·자동 진행·무음 설정과 마지막 화면은 기기별로 유지됩니다. 기기 사본은 최근 1개만 보관하며 브라우저 데이터 삭제 시 사라집니다.'));
  const recovery=guard.recovery();
  const tools=row(btn('백업 내보내기',()=>send(exportBackup(store)),'primary'),btn('파일 확인',()=>preview(true)));
  if(recovery) tools.append(btn('기기 사본 미리보기',()=>preview(false,true)));
  return box('info backup-panel',el('h2',area+' 기록 관리'),summary,tools,
    row(file,method,btn('복원 미리보기',()=>preview())),guide,info,
    btn(area+' 기록 초기화',()=>{
      if (confirm(area+' 학습 기록과 학습 설정을 초기화할까요? 현재 기록을 기기에 보관하며 이전 기기 사본은 덮어씁니다.')) {
        guard.protect();
        store.reset({approve:true});bookmarks.clear();location.reload();
      }
    },'danger'));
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
/** Isolate preferences from the v1 backup schema and the slide autoplay setting. */
function automaticPanel() {
  const delay=select('정답 대기 시간',delays.map(n=>[n,n+'초']),automatic.seconds,v=>save('seconds',Number(v)));
  delay.disabled=!automatic.advance;
  function save(key,value) {
    const next=autoSettings({...automatic,[key]:value});
    try { localStorage.setItem(port.key+':auto',JSON.stringify(next)); }
    catch { render();return notify('자동 진행 설정을 저장하지 못했습니다. 저장 공간을 확인하세요.'); }
    automatic=next;
    delay.disabled=!next.advance;
  }
  function saveEffect(key,value) {
    const next=effectSettings({...effects,[key]:value});
    try { localStorage.setItem(port.key+':effects',JSON.stringify(next)); }
    catch { render();return notify('효과 설정을 저장하지 못했습니다. 저장 공간을 확인하세요.'); }
    effects=next;
    applyEffects();
    if (key==='sound' && value) pauseAdvance();
    if (key==='sound' && value) gradeSound(true,{count:1,gained:true});
  }
  return box('config auto-config',
    box('fields',
      check('정답 후 자동 진행',automatic.advance,v=>save('advance',v)),
      field('정답 대기 시간',delay),
      check('정답 단어 자동 발음',automatic.readAnswer,v=>save('readAnswer',v)),
      check('단어카드 자동 발음',automatic.readCard,v=>save('readCard',v)),
      field('정답 효과',select('정답 효과',effectLevels,effects.level,v=>saveEffect('level',v))),
      check('효과음',effects.sound,v=>saveEffect('sound',v))),
    note('퀴즈에서 첫 시도에 맞히면 자동으로 넘어갑니다. 힌트나 재도전 후에는 직접 넘어가세요. 효과를 꺼도 정답·오답 표시는 남습니다.'));
}
function settings() {
  const s=store.state.settings;
  async function save(key,v) {
    if (!validSetting(key,v)) throw Error('설정값을 확인해 주세요.');
    store.configure({[key]:v});
    if (key==='size') {selection=await manager.setSize(v);resetDeck();rememberCard();}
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
  function preference(key,label){
    const control=select(label,readingOptions[key],reading.value[key],value=>{
      try{reading.set(key,value);}
      catch{control.value=reading.value[key];notify('화면 설정을 저장하지 못했습니다.');}
    });
    control.dataset.reading=key;
    return field(label,control);
  }
  settingsTabs([
    ['학습',box('config',box('fields reading-fields',numbers('size','DAY 단어 수',SIZES,'개'),field('글꼴',font),
      preference('theme','테마'),preference('size','글자 크기'),preference('spacing','줄 간격')),
      box('info sample',el('strong',sample?.word),el('span',sample?.pronunciation?'/'+sample.pronunciation+'/':'','phonetic'),el('span',sample?.meaning),el('span',sample?.example,'sample-example')),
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
    ['자동·효과',automaticPanel()],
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
  if (state==='speaking') stopChime();
  main.classList.toggle('speaking',state==='speaking');
  if (voices!==voiceList) {voiceList=voices;updateVoices(voices);}
});

/** Start an independent spelling session without replacing the selected deck. */
function practiceWeak(ids) {
  const scope=resolveScope(index,{type:'ids',ids,size:selection.scope.size});
  const started=startQuiz({index,scope},store,'spelling');
  if (!started.id) return notify('연습할 단어가 없습니다.');
  page=2;
  quizId=started.id;
  feedback=null;
  hinted=false;
  rememberSession(quizId);
  render();
  main.focus();
  window.scrollTo(0,0);
}

/** Show studied words first. Open each history on demand, including offline. */
function garden() {
  const plants=plantGarden(store.state,index.all);
  const grid=box('plant-grid'),summary=note(''),more=btn('더 보기',append);
  const scope=select('정원 범위',[['all','전체 교재'],['current','현재 범위']],'all',draw);
  const filter=select('성장 상태',[['all','모든 식물'],['water','물 주기'],
    ...growthStages.map((name,i)=>[i,name])],'all',draw);
  let rows,shown;
  function append(){
    for(const p of rows.slice(shown,shown+pageSize)){
      const w=index.item(p.id),tile=el('details',null,'plant');
      const head=el('summary'),icon=el('span',null,'plant-art');
      icon.style.backgroundPositionX=(100*p.level/(growthStages.length-1))+'%';
      head.append(icon,el('strong',w.word),el('span',growthStages[p.level]),
        el('small',p.water?'물 주기':p.due!=null?'복습 '+reviewDate(p.due).slice(5):'첫 퀴즈 도전'));
      tile.append(head);
      tile.ontoggle=()=>{
        if(!tile.open || tile.childElementCount>1) return;
        tile.append(note(index.book(index.owner(p.id)).title+' · '+w.meaning),
          btn(p.water?'물 주기 · 스펠링':'스펠링 연습',()=>practiceWeak([p.id]),'primary'),
          el('strong','성장 기록'));
        if(!p.history.length) tile.append(note('복습에 등록했어요.'));
        for(const h of [...p.history].reverse())
          tile.append(note(reviewDate(h.day)+' · '+h.label+(h.stage?' · '+h.stage:'')));
      };
      grid.append(tile);
    }
    shown+=pageSize;
    more.hidden=shown>=rows.length;
  }
  function draw(){
    const ids=scope.value==='all'?index.all.map(w=>w.id):selection.scope.ids;
    const list=ids.map(id=>plants.get(id)).filter(Boolean);
    rows=list.filter(p=>filter.value==='all' || (filter.value==='water'?p.water:String(p.level)===filter.value))
      .sort((a,b)=>(a.due??Infinity)-(b.due??Infinity));
    summary.textContent='심은 단어 '+list.length+'개 · 물 주기 '+list.filter(p=>p.water).length+'개';
    grid.replaceChildren();
    shown=0;
    append();
    if(!list.length) grid.append(note('단어카드에서 뜻을 보면 씨앗을 심을 수 있어요.'),btn('카드 학습 시작',()=>navigate(0),'primary'));
    else if(!rows.length) grid.append(note('이 조건에 맞는 식물이 없어요.'));
  }
  draw();
  const guide=el('details');
  guide.append(el('summary','식물은 어떻게 자라나요?'),note(growthStages.join(' → ')),
    note('첫 학습에 씨앗을 심어요. 복습일에 힌트 없이 맞히면 다음 일정이 잡혀요. 1·3·7·14·30일 간격을 마칠 때마다 자라요. 틀려도 자란 모습은 그대로예요.'));
  panel('단어 정원',row(scope,filter,summary),guide,grid,more);
}

/** Keep the two rates on the same set of graded questions. */
function insights() {
  const body=box('insights');
  const period=select('분석 기간',[[7,'최근 7일'],[30,'최근 30일']],7,draw);
  const scope=select('분석 범위',[['all','전체 교재'],['selected','현재 범위']],'all',draw);
  const card=(title,...nodes)=>box('insight',el('h2',title),...nodes);
  const metric=(title,value)=>box('stat-value',el('span',title),el('strong',value));
  function bar(label,n,max,text) {
    const fill=el('span');
    fill.style.width=(max?100*n/max:0)+'%';
    return box('stat-bar',el('span',label),box('stat-track',fill),el('span',text));
  }
  function breakdown(title,groups,name) {
    return card(title,...(groups.length?groups.map(([key,g])=>
      bar(name(key),g.first,g.total,rate(g.first,g.total)+' · '+g.first+'/'+g.total))
      :[note('채점 기록이 없습니다.')]));
  }
  function draw() {
    const plan=currentPlan();
    const items=scope.value==='all'?index.all:selection.scope.ids.map(id=>index.item(id));
    const {quiz:q,slides,days,parts,steps,weak}=analyze(store.state,items,plan.today,Number(period.value));
    const daily=el('details');
    const peak=Math.max(...days.map(d=>d.total+d.slideCount));
    daily.append(el('summary','날짜별 학습량과 퀴즈 정답률'),
      note('퀴즈 + 슬라이드 채점 수 · 퀴즈 최초 → 최종 정답률'),
      ...days.reverse().map(d=>bar(reviewDate(d.day).slice(5),d.total+d.slideCount,peak,
        d.total+' + '+d.slideCount+(d.total?' · '+rate(d.first,d.total)+' → '+rate(d.correct,d.total):''))));
    const misses=card('자주 틀린 단어',note('퀴즈 첫 오답과 슬라이드 오답을 합산합니다. 건너뜀은 제외합니다.'));
    if(weak.length) misses.append(btn('약점 스펠링 연습 · '+weak.length+'개',
      ()=>practiceWeak(weak.map(v=>v.word.id)),'primary'),
      ...weak.map(v=>bar(v.word.word,v.count,weak[0].count,v.count+'회')));
    else misses.append(note('선택한 기간에 틀린 단어가 없습니다.'));
    body.replaceChildren(box('stat-values',metric('퀴즈 채점',q.total+'문제'),
      metric('최초 정답률',rate(q.first,q.total)),metric('최종 정답률',rate(q.correct,q.total))),
      note('두 번째에 정답 '+q.recovered+'개 · 최종 오답 '+(q.total-q.correct)+'개 · 건너뜀 '+q.skip+'개 (정답률 제외)'),
      daily,box('stats-grid',misses,box('insights',breakdown('품사별 퀴즈 · 최초 정답률',parts,k=>posNames[k]),
        breakdown('슬라이드 · '+slides.total+'문제 채점 · 건너뜀 '+slides.skip+'개',steps,stageTitle))));
  }
  draw();
  const plan=currentPlan(),due=forecast(plan),max=Math.max(...due.map(d=>d.count));
  return box('insights',row(period,scope),body,
    card('전체 교재 · '+studyStreak(store.state.events).count+'일 연속 학습',
      row(el('h2','복습 예정'),btn('오늘 복습하기 · '+plan.due.length+'개',()=>navigate(6))),
      note('기한이 지난 '+plan.overdue+'개는 오늘 복습에 포함됩니다.'),
      ...due.map((d,i)=>bar(i?reviewDate(d.day).slice(5):'오늘',d.count,max,d.count+'개'))));
}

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
  const history=el('details');
  history.append(el('summary','전체 기간 · 교재와 단계별 상세 기록'),box('stats-grid',group('현재 범위',selection.scope.ids),group('전체',index.all.map(w=>w.id)),
    ...index.books.map(bookStats)),
    slideStats(store));
  panel('통계',insights(),history);
}

window.addEventListener('storage',e=>{
  if (store && (e.key===port.key || e.key===null)) {
    try {if (store.stale()) fatal({code:'STALE'});}
    catch (error) {fatal(error);}
  }
});
document.addEventListener('visibilitychange',()=>{
  if (document.hidden && !slideView) pauseAdvance();
});
window.addEventListener('pagehide',e=>{
  slideView?.pause();clearEffect();pauseAdvance();
  if (!e.persisted) {closeSlides();wake.dispose();audio.dispose();}
});
async function init() {
  $('menu').disabled=true;
  try {
    const books=await loader.list();
    index=await loader.loadAll();
    port=storagePort(channel,window.localStorage);
    studyMode=localStorage.getItem(port.key+':silent')==='true'?'silent':'normal';
    modesControl.value=studyMode;
    reading??=bindReading(localStorage,port.key);
    try { automatic=autoSettings(JSON.parse(localStorage.getItem(port.key+':auto'))); }
    catch { automatic=autoSettings(); }
    try { effects=effectSettings(JSON.parse(localStorage.getItem(port.key+':effects'))); }
    catch { effects=effectSettings(); }
    applyEffects();
    applyFont(localStorage.getItem(port.key+':font'));
    store=openStore({storage:port.storage,index});
    guard=backupGuard(store,localStorage,port.key);
    bookmarks=bookmarkPort(localStorage,port.key);
    const saved=bookmarks.read();
    const route=location.hash;
    const task=route==='#continue'?continuation(store,saved):null;
    const scope=restoreScope(index,saved?.scope) || task?.scope;
    const input=scope && ['#continue','#scope','#study','#review'].includes(route)
      ?scopeInfo(scope):{bookId:books[0].id,size:store.state.settings.size};
    selection=await manager.select(input);
    resetDeck();
    if (task?.kind==='card') {
      deck=task.order;cursor=task.cursor;reverse=task.reverse;
    } else if (task?.kind==='slide') {
      page=1;slideResume=task.id;
    } else if (task) {
      page=task.kind==='review'?6:2;quizId=task.id;
    } else if (route==='#review') page=6;
    if (['#continue','#scope','#study','#review'].includes(route))
      history.replaceState(null,'',location.pathname+location.search);
    render();
    $('menu').disabled=false;
    modesControl.disabled=false;
    if(!localStorage.getItem(port.key+':gestures') && page===0 && route!=='#scope'){
      notify('좌우로 밀어 이동 · 단어와 예문은 눌러서 확인하고 길게 눌러 들어요.');
      try{localStorage.setItem(port.key+':gestures','1');}catch{}
    }
    if (route==='#scope') scopeDialog();
    if (route==='#continue' && !task) notify('이어갈 학습이 없어 단어카드를 열었습니다.');
  } catch (error) {fatal(error);}
}
init();
