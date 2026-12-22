import {slideAudio} from './speech.js';
import {graded,slideExercise,slideState,transition} from './slide-session.js';

/** Bind one validated session to the shared speech and screen services. */
export function createSlideController({store,sessionId,audio,wake,timer=globalThis,mode='normal',
  render=()=>{},onError=()=>{},onGrade=()=>{},willSound=()=>false,pace={}}) {
  const check=store.resume(sessionId);
  if (!check.valid) throw new Error(check.issues.map(i=>i.code).join(', '));
  const s=check.record.snapshot;
  let step=s.step;
  let state,question,turn,item,historyIndex,chosen=[],hintTimer,picked,feedbackTimer,holding=false;
  let paused=false,hint=false,disposed=false,playing=false,listening=false,done=false;
  let failure='',blocked=false,revision=0,retryWrite;
  const silent=mode==='silent';
  const settings=()=>mode==='normal'?store.state.settings:{...store.state.settings,autoPlay:!silent};
  const active=()=>!disposed && !paused && !hint && !retryWrite && historyIndex===null && !!state.current;
  const allowed=()=>!silent && (step<=3 || step===7 || !!turn?.answer);
  const ready=()=>done && (!graded(step) || !!turn?.answer);
  function model() {
    return {state,step,turn,question,item,chosen:[...chosen],picked,paused,hint,playing,listening,done,
      failure,blocked,readOnly:historyIndex!==null,canPlay:active() && allowed() && !listening,
      canSubmit:active() && !turn?.answer && !listening && !blocked && (!question?.listening || done),
      saveFailed:!!retryWrite,
      canNext:historyIndex!==null || (active() && ready() && !playing),
      canPrevious:(historyIndex??state.history.length)>0 && !!state.current};
  }
  function draw() {if (!disposed) render(model());}
  /** 채점 표시 대기를 취소한다. */
  function endHold() {
    if (feedbackTimer!==undefined) timer.clearTimeout(feedbackTimer);
    feedbackTimer=undefined;
    holding=false;
  }
  /**
   * 채점 결과를 보여 준 뒤 이어서 실행한다. 멈춤이나 이동이 있으면 취소된다.
   * @param {number|undefined} ms 대기 시간. 없으면 즉시 실행한다.
   * @param {Function} after 이어서 실행할 작업
   */
  function holdFeedback(ms,after) {
    if (!ms) return after();
    holding=true;
    draw();
    feedbackTimer=timer.setTimeout(()=>{
      endHold();
      if (!disposed && !paused) after();
    },ms);
  }
  function reset() {
    revision++;
    timer.clearTimeout(hintTimer);
    endHold();
    picked=null;
    audio.cancel();
    playing=listening=hint=paused=done=blocked=false;
    failure='';
    chosen=[];
  }
  function refresh() {
    state=slideState(store.state.sessions[sessionId],store.state.events);
    turn=state.current;
  }
  function write(action,after) {
    const token=action==='review'?sessionId+':round:'+(state.round+1):turn.token;
    function attempt() {
      if (disposed) return;
      const base=store.state;
      try {
        const next=transition(base,sessionId,token,action,store.clock());
        if (!next) return;
        store.commit(base,next);
      } catch (e) {
        retryWrite=attempt;
        revision++;
        audio.cancel();
        playing=listening=false;
        failure='저장되지 않았습니다. 다시 저장해 주세요.';
        onError(e);
        draw();
        return;
      }
      if (retryWrite) failure='';
      retryWrite=null;
      refresh();
      after();
    }
    attempt();
  }
  function prepareQuestion() {
    item=store.index.item(turn.id);
    question=slideExercise(store.index,s,turn);
    if(silent && question.listening) question={...question,listening:false};
    step=question.step;
  }
  function open() {
    reset();
    historyIndex=null;
    refresh();
    const running=!!turn || state.phase==='review';
    if (wake.status().wanted!==running) wake.setWanted(running);
    if (!turn) {draw();return;}
    prepareQuestion();
    if(silent) done=true;
    blocked=!!question.reason;
    if (blocked) failure=question.reason;
    if (settings().autoPlay && allowed() && !blocked) play();
    else draw();
  }
  function advance() {
    if (active() && ready() && !playing) write(silent?'viewed':'heard',open);
  }
  function barrier() {
    if (active() && ready() && settings().autoPlay && !holding) advance();
    else draw();
  }
  function fail(result) {
    if (result.code==='CANCELLED') {draw();return;}
    write('failure',()=>{
      failure=result.message || '음성 작업 실패 · 다시 시도해 주세요.';
      draw();
    });
  }
  async function play() {
    if (!active() || !allowed() || listening || blocked) return;
    const ticket=++revision;
    endHold();
    failure='';done=false;playing=true;
    const promise=slideAudio(audio,item,step,settings(),{
      bilingual:mode==='listen',answered:!!turn.answer,recognition:step===6 && turn.answer?{graded:true}:undefined});
    draw();
    const result=await promise;
    if (disposed || ticket!==revision) return;
    playing=false;
    if (result.code!=='DONE') {fail(result);return;}
    done=true;
    barrier();
  }
  function submit(correct) {
    if (!model().canSubmit) return;
    write(correct?'correct':'wrong',()=>{
      const shown=correct?pace.correct:pace.wrong;
      // 효과음이 나는 동안 발음을 멈췄다가 이어서 재생한다.
      const interrupted=playing && willSound();
      if (interrupted) audio.pause();
      onGrade(correct,state);
      if (interrupted) {
        return holdFeedback(pace.speech,()=>{
          audio.resume();
          holdFeedback(shown-pace.speech,barrier);
        });
      }
      if (!settings().autoPlay) return draw();
      if (step===3 && (done || playing || failure)) holdFeedback(shown,barrier);
      else holdFeedback(pace.speech,play);
    });
  }
  function choose(id) {
    if (!model().canSubmit || !question?.options?.some(o=>o.id===id)) return;
    picked=id;
    submit(id===turn.id);
  }
  function tile(key) {
    if (step!==4 || !model().canSubmit) return;
    const bank=question.tiles;
    if (key==='Backspace') chosen.pop();
    else if (key==='Delete') chosen=[];
    else {
      const t=bank.find(t=>!chosen.includes(t.id) &&
        (key===t.id || String(key).toLowerCase()===t.letter.toLowerCase()));
      if (!t) return;
      chosen.push(t.id);
    }
    if (chosen.length===bank.length)
      submit(chosen.map(id=>bank.find(t=>t.id===id).letter).join('').toLowerCase()===item.word.toLowerCase());
    else draw();
  }
  async function listen(event) {
    if (mode!=='normal' || step!==6 || !model().canSubmit || event?.type!=='click' || !event.isTrusted) return;
    const ticket=++revision;
    listening=true;failure='';
    const pending=audio.listen(event,item.word,settings());
    draw();
    const result=await pending;
    if (disposed || ticket!==revision) return;
    listening=false;
    if (!result.graded) fail(result);
    else submit(result.code==='CORRECT');
  }
  function showHint() {
    if (!active() || ![2,5].includes(step) || turn.answer) return;
    write('hint',()=>{
      hint=true;
      if (playing) audio.pause();
      const ticket=revision;
      hintTimer=timer.setTimeout(()=>{
        if (ticket!==revision || disposed) return;
        hint=false;
        if (playing && !paused) audio.resume();
        barrier();
      },settings().hint*1000);
      draw();
    });
  }
  function pause(hard=false) {
    if (disposed || !state.current || historyIndex!==null || retryWrite) return;
    paused=true;
    endHold();
    if (hard || listening) {
      revision++;audio.cancel();playing=listening=false;
      timer.clearTimeout(hintTimer);hint=false;
    } else if (playing) audio.pause();
    draw();
  }
  function resume() {
    if (disposed || !paused || retryWrite) return;
    paused=false;
    if (hint) return draw();
    if (playing) audio.resume();
    else if (!done && allowed() && settings().autoPlay && !failure) return play();
    barrier();
  }
  function browse(delta) {
    if (disposed || !state.current || retryWrite) return;
    const n=(historyIndex??state.history.length)+delta;
    if (n===state.history.length) return open();
    if (n<0 || n>=state.history.length) return;
    reset();
    historyIndex=n;
    turn=state.history[n];
    prepareQuestion();
    draw();
  }
  function dispose() {
    disposed=true;
    reset();
    wake.setWanted(false);
  }
  open();
  return {model,play,choose,tile,listen,showHint,pause,resume,dispose,
    retrySave(){if (!disposed && retryWrite) {paused=false;retryWrite();}},
    previous(){if (model().canPrevious) browse(-1);},
    next(){if (historyIndex!==null) browse(1);else advance();},
    skip(){if (active()) write('skip',open);},
    review(){if (!disposed && state.phase==='review' && !retryWrite) write('review',open);},
  };
}
