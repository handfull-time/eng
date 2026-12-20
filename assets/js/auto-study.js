export const delays=Object.freeze([1,2,3,5]);

/** Device-only preferences. Ignore malformed data and opt in explicitly. */
export function autoSettings(input) {
  return {
    advance:input?.advance===true,
    seconds:delays.includes(input?.seconds)?input.seconds:2,
    readAnswer:input?.readAnswer===true,
    readCard:input?.readCard===true
  };
}

/** A second choice or a hint leaves the explanation on screen. */
export function canAdvance(answer,settings) {
  return settings.advance && answer.outcome==='correct' && !answer.assisted;
}

/** Own one countdown. A paused or disposed task cannot be revived by late TTS. */
export function createAdvance({seconds,update,next,clock=globalThis}) {
  let revision=0,timer,disposed=false,paused=false;
  function cancel() {
    revision++;
    clock.clearTimeout(timer);
  }
  function pause() {
    if (disposed) return;
    cancel();
    paused=true;
    update('paused');
  }
  async function start(speech) {
    if (disposed) return;
    cancel();
    paused=false;
    const token=revision;
    if (speech) {
      update('speaking');
      let ok=false;
      try {ok=await speech();} catch { /* Keep manual navigation available. */ }
      if (token!==revision) return;
      if (!ok) return pause();
    }
    function tick(left) {
      if (token!==revision) return;
      if (!left) {
        disposed=true;
        next();
        return;
      }
      update('waiting',left);
      timer=clock.setTimeout(()=>tick(left-1),1000);
    }
    tick(seconds);
  }
  return {start,pause,get paused(){return paused;},dispose(){disposed=true;cancel();}};
}
