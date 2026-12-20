const EDGE=26, DISTANCE=56, HOLD=550;

/** Ignore browser edges, short taps and predominantly vertical scrolling. */
export function swipe(x,dx,dy,width){
  if(x<EDGE || x>width-EDGE || Math.abs(dx)<DISTANCE || Math.abs(dx)<1.6*Math.abs(dy)) return 0;
  return dx<0?1:-1;
}

/** Bind to one rendered view. Never synthesize a click after a hold or swipe. */
export function gestures(root,{move,hold}){
  root.classList.add('gesture-area');
  let start,timer,suppress=false;
  function cancel(){clearTimeout(timer);start=null;}
  root.addEventListener('pointerdown',e=>{
    cancel();
    suppress=false;
    if(!e.isPrimary || e.button!==0 || e.target.closest('input,select,a,button:not(.face)')) return;
    start={id:e.pointerId,x:e.clientX,y:e.clientY};
    if(hold && e.target.closest('.face,.sentence,.prompt,.answer-grid strong,.example-answer p,.slide-prompt h2')){
      timer=setTimeout(()=>{
        if(!root.isConnected || document.hidden || document.querySelector('dialog[open]')) return;
        suppress=true;
        hold(e.target);
      },HOLD);
    }
  });
  root.addEventListener('pointermove',e=>{
    if(start?.id===e.pointerId && Math.hypot(e.clientX-start.x,e.clientY-start.y)>10) clearTimeout(timer);
  });
  root.addEventListener('pointerup',e=>{
    if(start?.id!==e.pointerId)return;
    const delta=swipe(start.x,e.clientX-start.x,e.clientY-start.y,innerWidth);
    cancel();
    if(delta && !suppress && e.pointerType!=='mouse'){
      suppress=true;
      move?.(delta);
    }
  });
  root.addEventListener('pointercancel',cancel);
  root.addEventListener('pointerleave',e=>{if(e.pointerType==='mouse')cancel();});
  root.addEventListener('contextmenu',e=>{if(start && hold)e.preventDefault();});
  root.addEventListener('click',e=>{
    if(suppress && e.detail){e.preventDefault();e.stopImmediatePropagation();suppress=false;}
  },true);
}
