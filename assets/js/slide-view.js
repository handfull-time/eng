import {plan} from './learning-session.js';
import {gestures} from './gestures.js';
import {posNames} from './garden.js';
import {graded,startSlide,slideRecords,sameScope} from './slide-session.js';
import {course,activities,names,stageTitle,nextActivity,REVERSE,MIXED,CONTINUOUS} from './slide-course.js';
import {createSlideController} from './slide-controller.js';
import {pace,slideCombo,verdictText} from './feedback.js';
import {clearEffect} from './quiz-effects.js';

function node(tag,text,cls) {
  const n=document.createElement(tag);
  if (text!=null) n.textContent=text;
  if (cls) n.className=cls;
  return n;
}
const text=(value,cls='')=>node('p',value,cls);
function box(cls,...children) {
  const n=node('div',null,cls);
  n.append(...children);
  return n;
}
function label(scope,index) {
  const books=scope.bookIds.map(id=>index.book(id)?.title??id).join(', ');
  return (books || '선택 없음')+(scope.day?' · DAY '+String(scope.day).padStart(2,'0'):
    scope.type==='ids'?' · 직접 선택':' · 전체')+' · '+scope.size+'개 단위';
}
function resultLine(v) {
  const values=['진행 '+v.firstDone+'/'+v.snapshot.count];
  if (v.initialRate!==null) values.push('최초 '+v.initialRate+' ('+v.correct+'/'+v.attempted+')',
    '미판정 '+(v.snapshot.count-v.attempted),'복습 '+v.round+'회','해결 '+v.resolved,
    '미해결 오답 '+v.unresolved);
  values.push('제외 '+v.excluded,'건너뜀 '+v.skipped,'힌트 '+v.hints,'음성 오류 '+v.failures);
  return values.join(' · ');
}
const phaseLabel=v=>({complete:'완료',incomplete:'미완료',review:'복습 대기'}[v.phase]??'진행 중');

/** Session history is grouped by frozen book/day labels, never re-bucketed. */
export function slideStats(store) {
  const root=node('details');
  const records=slideRecords(store);
  root.append(node('summary','슬라이드 단계 기록 · '+records.length+'건'));
  for (const {state:v,check} of records) {
    const s=v.snapshot;
    const entry=box('info',node('strong',label(s,store.index)+' · '+stageTitle(s.step)+' · '+phaseLabel(v)),
      text(resultLine(v)),text(s.createdAt.slice(0,10)+' · 범위 '+s.total+'개 · 출제 '+s.count+'개','muted'));
    if (!check.valid) entry.append(text(check.issues.map(e=>e.code).join(', '),'bad'));
    root.append(entry);
  }
  return root;
}

/** Mount one slide route. The app owns shared audio and lock lifetimes. */
export function mountSlides({main,selection,store,audio,wake,report,resumeId,onLaunch,onGrade,willSound,showCombo=()=>true,mode='normal',continuous=false}) {
  const availableStep=step=>mode==='silent'?![2,6,CONTINUOUS].includes(step):mode!=='listen' || step!==6;
  let controller,disposed=false,lockLabel,fresh=false,shownToken;
  const {scope,index}=selection;
  const lockStatus=state=>{
    if (!lockLabel) return;
    lockLabel.textContent=state.active?'화면 유지 중':state.code==='REQUESTING'?'화면 요청 중':
      state.message+(state.retryable?' 재시도':'');
    lockLabel.title=state.message;
    lockLabel.setAttribute('aria-label',state.message+' · 화면 유지 재시도');
    lockLabel.disabled=!state.retryable;
  };
  const unsubscribe=wake.subscribe(lockStatus);
  function lockButton() {
    lockLabel=button('',()=>wake.retry());
    lockLabel.setAttribute('aria-live','polite');
    lockStatus(wake.status());
    return lockLabel;
  }
  const safely=fn=>e=>{try {fn(e);} catch (error) {report(error);}};
  function button(title,action,cls='',disabled=false) {
    const b=node('button',title,cls);
    b.type='button';b.disabled=disabled;
    b.onclick=safely(e=>{if (b.isConnected && !disposed && !b.disabled) action(e);});
    return b;
  }
  function close() {
    controller?.dispose();
    clearEffect();
    controller=null;lockLabel=null;
  }
  function show(root) {
    const focus=main.contains(document.activeElement)?document.activeElement.textContent:null;
    main.replaceChildren(root);
    if (focus) [...root.querySelectorAll('button:enabled')].find(b=>b.textContent===focus)?.focus({preventScroll:true});
    window.scrollTo(0,0);
  }
  function menu() {
    close();
    const records=slideRecords(store);
    const current=records.filter(r=>sameScope(r.state.snapshot,scope));
    const list=box('stage-list');
    let complete=0;
    activities.forEach(step=>{
      const p=plan(selection,'slide',step);
      const latest=current.find(r=>r.state.snapshot.step===step);
      const cleared=latest?.check.valid && latest.state.complete;
      if (cleared && step!==CONTINUOUS) complete++;
      if (step===CONTINUOUS) list.append(node('h2','별도 연습'));
      const number=course.indexOf(step)+1;
      const line=box('stage-row',node('strong',(number?number+'. ':'')+names[step]),
        text('출제 '+p.count+' / '+p.total+(p.excluded.length?' · 제외 '+p.excluded.length+
          (step===5?' (검수·보기 조건)':' (보기 부족)'):'')+
          (step===6?' · 선택 학습':step===MIXED?' · 5가지 유형 혼합':'')+
          (latest?' · '+(latest.check.valid?phaseLabel(latest.state):'검증 필요'):''),'muted'));
      line.dataset.activity=step;
      if(!availableStep(step)){
        line.append(text('현재 모드에서 생략','muted'));
        list.append(line);
        return;
      }
      if (latest?.check.valid && (latest.state.current || latest.state.phase==='review'))
        line.append(button('이어하기',()=>launch(latest.state.snapshot.sessionId),'link'));
      line.append(button(p.canStart?'시작':'시작 불가',()=>start(selection,step),'primary',!p.canStart));
      list.append(line);
    });
    const history=node('details');
    history.append(node('summary','저장된 세션 · '+records.length+'건'));
    for (const {state:v,check} of records) {
      const s=v.snapshot;
      const item=box('info',text(label(s,index)+' · '+stageTitle(s.step)+' · '+phaseLabel(v)),text(resultLine(v),'muted'));
      if (!check.valid) item.append(text('다시 시작 불가 · '+check.issues.map(i=>i.code).join(', ')+' · 기록을 보존했습니다. 위에서 새로 시작하세요.','bad'));
      else if (v.current || v.phase==='review') item.append(button('저장된 단계 열기',()=>launch(s.sessionId)));
      history.append(item);
    }
    show(box('panel',node('h1','슬라이드'),
      text(label(scope,index)+' · '+scope.count+'개 · '+complete+'/'+course.length+'단계 완료'),list,history));
  }
  function start(source,step) {
    const id=startSlide(source,store,step);
    if (id) launch(id);
  }
  function launch(id) {
    if(!availableStep(store.state.sessions[id]?.snapshot.step)){
      menu();
      main.firstElementChild.prepend(text('이 단계는 일반 모드에서 이어갈 수 있어요.','info'));
      return;
    }
    close();
    controller=createSlideController({store,audio,wake,sessionId:id,mode,pace,willSound,render:draw,onError:report,
      onGrade(correct,state){fresh=true;onGrade?.(correct,slideCombo(state));}});
    onLaunch?.(id);
  }
  function draw(m) {
    if (disposed) return;
    const {state:v,step,turn:t,item:w,question:q}=m;
    if (shownToken!==t?.token) clearEffect();
    shownToken=t?.token;
    const s=v.snapshot;
    const original={index,scope:{...s,days:[]}};
    const restart=button('다시 시작',()=>{
      if (confirm('기존 기록을 남기고 이 단계를 새로 시작할까요?')) start(original,s.step);
    });
    const leave=button('단계 목록',menu);
    const title=stageTitle(s.step);
    if (!t) {
      const actions=box('row',leave,restart);
      if (m.saveFailed) actions.append(button('다시 저장',()=>controller.retrySave(),'primary'));
      else if (v.phase==='review') actions.append(button('복습 시작',()=>controller.review(),'primary'),lockButton());
      else if (nextActivity(s.step)) {
        const available=course.slice(course.indexOf(s.step)+1).filter(id=>availableStep(id) && plan(original,'slide',id).canStart);
        const [nextId,after]=available;
        if (nextId) actions.append(button('다음 단계 · '+names[nextId],()=>start(original,nextId),'primary'));
        if (nextId===6 && after)
          actions.append(button('말하기 생략 · '+names[after],()=>start(original,after)));
      }
      show(box('panel result slide-result',node('h1',title+' · '+phaseLabel(v)),text(label(s,index)),text(resultLine(v),'info'),
        text(m.failure || (v.phase==='review'?'오답만 다시 연습하거나 단계 목록으로 돌아갈 수 있습니다.':
          v.complete?'단계를 마쳤어요. 정원을 잘 가꾸고 있어요!':'건너뛴 단어는 다음에 다시 연습해요.')),actions));
      return;
    }
    const format=s.step===MIXED?(q.listening?'듣고 뜻 선택':names[step]):'첫 학습';
    const head=box('row between',node('strong',title),text((t.round?'복습 '+t.round+'회차':format)+
      ' · '+(t.i+1)+' / '+t.length+' · 제외 '+s.excluded.length),leave);
    const prompt=box('slide-prompt'),actions=box('slide-actions');
    const shown=m.readOnly || !!t.answer;
    const audioPrompt=step===2 || (q.listening && !t.answer);
    const word=step===CONTINUOUS?'♫':step===5?(t.answer?w.example:w.cloze.blank):
      audioPrompt?(m.hint?w.meaning:'♫'):[4,6,REVERSE].includes(step)?w.meaning:w.word;
    const heading=node('h2',m.paused?'일시정지':word,step===5?'sentence':'');
    if (step===2 && !m.paused && word==='♫' && m.playing) heading.classList.add('playing-note');
    if (!m.paused && !audioPrompt && [1,3,5].includes(step)) heading.lang='en';
    prompt.append(heading);
    if (!m.paused) {
      if (step===1) {
        const detail=text(null,'muted');
        detail.append(node('span','/'+w.pronunciation+'/','phonetic'),' · '+posNames[w.pos]);
        prompt.append(detail,text(w.meaning));
      }
      if (step===2) {
        prompt.append(text(m.hint?w.word:'발음을 듣고 뜻을 떠올려 보세요.'));
        actions.append(button('뜻 보기',()=>controller.showHint(),'link',!m.canPlay || m.hint));
      }
      if (step===7) prompt.append(text('소리에 집중해 보세요.'));
      if (step===3 || step===5 || step===REVERSE) {
        const choices=box('slide-choices');
        for (const o of q.options??[]) choices.append(button(o.label,()=>controller.choose(o.id),
          !t.answer?'':o.id===w.id?'solution':o.id===m.picked?'miss':'',!m.canSubmit));
        actions.append(choices);
        if (step===5) {
          if (m.hint || t.answer) prompt.append(text(w.translation,'muted'));
          if (!shown) prompt.append(button('해석 힌트',()=>controller.showHint(),'link',m.hint));
        }
      }
      if (step===4 && !q.reason) {
        prompt.append(text(t.answer?w.word:m.chosen.map(k=>q.tiles.find(x=>x.id===k).letter).join('')+
          '＿'.repeat(q.tiles.length-m.chosen.length),'assembled'));
        const bank=box('tiles');
        for (const tile of q.tiles) bank.append(button(tile.letter,()=>controller.tile(tile.id),'',
          !m.canSubmit || m.chosen.includes(tile.id)));
        actions.append(bank,box('middle',button('한 글자 삭제',()=>controller.tile('Backspace'),'',!m.canSubmit),
          button('초기화',()=>controller.tile('Delete'),'',!m.canSubmit)));
      }
      if (step===6) {
        if (t.answer) prompt.append(text(w.word));
        actions.append(button(m.listening?'듣는 중…':'마이크 시작',e=>controller.listen(e),'primary',!m.canSubmit),
          text('브라우저가 음성을 원격 서비스에 보낼 수 있습니다. 발음 점수가 아닙니다.','muted'));
      }
    }
    const info=m.failure || (m.readOnly?'다시 보기 · 채점하지 않습니다':m.paused?'멈춤':
      t.answer?verdictText(t.answer,step===3?w.meaning:step===5?w.cloze.answer:w.word,showCombo()?slideCombo(v).count:0):
      m.hint?'힌트 표시 중':m.playing?'발음 재생 중':m.listening?'말씀해 주세요':
      q.listening?(m.done?'들은 단어의 뜻을 고르세요':'다시 듣기를 눌러 먼저 들어 보세요'):
      mode==='silent'?(graded(step)?'답을 입력해 주세요':'읽고 다음을 누르세요'):
      m.done?'재생 완료':graded(step)?'답을 입력해 주세요':'듣기를 눌러 시작하세요');
    const previous=(step===3 || s.step===MIXED) && !m.readOnly && !t.answer && !m.failure && v.history.at(-1)?.answer;
    const live=text((previous?'직전 '+(previous==='correct'?'정답':'오답')+' · ':'')+info,
      m.failure || t.answer==='wrong'?'bad':'good');
    live.setAttribute('role','status');
    if (t.answer && !m.failure && !m.readOnly && !m.paused) live.classList.add('verdict',t.answer);
    const nav=box('slide-nav',button('이전',()=>controller.previous(),'',!m.canPrevious),
      button(m.paused?(step===2?'다시 시작':'다시 시작'):'일시정지',()=>m.paused?controller.resume():controller.pause(),'',m.readOnly || m.saveFailed),
      button('다시 듣기',()=>controller.play(),'link',!m.canPlay),
      button('건너뛰기',()=>controller.skip(),'',m.readOnly || m.paused || m.hint || m.saveFailed),
      button('다음',()=>controller.next(),'primary',!m.canNext));
    if (step===2) restart.textContent='단계 처음부터';
    const extra=box('row between',restart,lockButton());
    if (m.saveFailed) extra.prepend(button('다시 저장',()=>controller.retrySave(),'primary'));
    const footer=node('details');
    footer.append(node('summary',label(s,index)+' · '+v.firstDone+'/'+s.count+' 진행'),text(resultLine(v)));
    const screen=box('panel slide-screen',head,box('slide-body',prompt,actions),live,nav,extra,footer);
    if (fresh) screen.classList.add('fresh');
    fresh=false;
    show(screen);
    gestures(main.firstElementChild,{
      move:delta=>{if(delta===1 && m.canNext && (t.answer || !graded(step))) nav.lastElementChild.click();},
      hold:m.canPlay && !m.playing?()=>controller.play():null
    });
  }
  function key(e) {
    if (!controller || document.querySelector('dialog[open]') || e.altKey || e.ctrlKey || e.metaKey) return;
    const m=controller.model();
    if (m.step===4 && m.canSubmit && (/^[a-z]$/i.test(e.key) || ['Backspace','Delete'].includes(e.key))) {
      e.preventDefault();if (!e.repeat) controller.tile(e.key);
    } else if (e.key==='ArrowLeft') controller.previous();
    else if (e.key==='ArrowRight') controller.next();
  }
  function visibility() {if (document.hidden) controller?.pause(true);}
  document.addEventListener('keydown',key);
  document.addEventListener('visibilitychange',visibility);
  if (continuous) start(selection,CONTINUOUS);
  else if (resumeId) launch(resumeId);
  else menu();
  return {current:()=>controller?.model().state.snapshot.sessionId,pause:()=>controller?.pause(true),dispose(){
    disposed=true;close();unsubscribe();
    document.removeEventListener('keydown',key);
    document.removeEventListener('visibilitychange',visibility);
  }};
}
