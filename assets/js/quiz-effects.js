const colors=['#ffbf26','#ff5384','#00bdaa','#6653ff','#ff7334','#1598ff'];
const duration={correct:860,wrong:800,retry:880,perfect:3400};
let active;

/** Cancel the previous effect on navigation or a quick second answer. */
export function clearEffect() {
  if (!active) return;
  cancelAnimationFrame(active.frame);
  clearTimeout(active.timer);
  active.layer.remove();
  active=null;
}

/** Draw a rising comet and a spreading ring of fading sparks. */
function burst(ctx,x,y,r,t,color,launch) {
  if (t<0 || t>=1) return;
  ctx.strokeStyle=color;
  ctx.lineWidth=2.6;
  if (launch && t<.22) {
    const h=y+r*2*(1-t/.22)**2;
    ctx.beginPath();
    ctx.moveTo(x,h);
    ctx.lineTo(x,h+r*.32);
    ctx.stroke();
    return;
  }
  const p=launch?(t-.22)/.78:t;
  ctx.globalAlpha=1-p*p;
  for (let i=0;i<44;i++) {
    const a=i*Math.PI/22;
    const radius=r*(i%2?.65:1)*(.9+.1*Math.cos(i*17));
    const dx=Math.cos(a)*radius,dy=Math.sin(a)*radius;
    const point=u=>[x+dx*u*(2-u),y+dy*u*(2-u)+r*.55*u*u];
    ctx.strokeStyle=i%5?color:'#ffd453';
    ctx.beginPath();
    ctx.moveTo(...point(Math.max(0,p-.12)));
    ctx.lineTo(...point(p));
    ctx.stroke();
  }
  ctx.globalAlpha=1;
}

/** Branching bolts without a full-screen flash. */
function lightning(ctx,w,h,t) {
  const size=Math.min(w*.23,h*.34);
  ctx.shadowColor='#5947e5';
  ctx.shadowBlur=9;
  ctx.globalAlpha=Math.min(1,(1-t)*2);
  for (const side of [-1,1]) {
    ctx.save();
    ctx.translate(w/2+side*Math.min(w*.31,184),h/2);
    ctx.scale(side*size,size);
    ctx.beginPath();
    ctx.moveTo(.28,-1);
    ctx.lineTo(-.05,-.32);
    ctx.lineTo(.17,-.39);
    ctx.lineTo(-.21,.23);
    ctx.lineTo(.08,.1);
    ctx.lineTo(-.28,.95);
    ctx.moveTo(.04,-.18);
    ctx.lineTo(.4,.06);
    ctx.lineTo(.34,.14);
    ctx.lineTo(.55,.42);
    for (const [width,color] of [[6,'#6049df'],[3,'#fff5a3']]) {
      ctx.strokeStyle=color;
      ctx.lineWidth=width/size;
      ctx.stroke();
    }
    ctx.restore();
  }
}

/** Nonblocking feedback. Reduced motion keeps just the short label. */
export function showEffect(kind) {
  clearEffect();
  const layer=document.createElement('div');
  layer.className='quiz-effect '+kind;
  layer.setAttribute('role','status');
  const badge=document.createElement('strong');
  badge.textContent=kind==='perfect'?'100% 만점!':kind==='correct'?'정답':'오답';
  layer.append(badge);
  if (kind==='retry') {
    const hint=document.createElement('small');
    hint.textContent='한 번 더 선택하세요';
    badge.append(hint);
  }
  document.body.append(layer);
  const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ms=reduced?Math.min(900,duration[kind]):duration[kind];
  active={layer,timer:setTimeout(clearEffect,ms)};
  if (reduced) return;
  const canvas=document.createElement('canvas');
  canvas.setAttribute('aria-hidden','true');
  layer.prepend(canvas);
  const w=layer.clientWidth,h=layer.clientHeight;
  const scale=Math.min(devicePixelRatio,2);
  canvas.width=w*scale;
  canvas.height=h*scale;
  const ctx=canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(scale,scale);
  ctx.lineCap='round';
  const start=performance.now();
  const radius=Math.min(w*.19,h*.27,150);
  function draw(now) {
    const elapsed=Math.max(0,now-start);
    ctx.clearRect(0,0,w,h);
    if (kind==='perfect') {
      for (let i=0;i<18;i++) {
        const x=w*(.13+.74*((i*7)%17)/16);
        const y=h*(.18+.5*((i*5)%11)/10);
        burst(ctx,x,y,radius*(1+i%3*.18),(elapsed-i*132)/1140,colors[i%6],true);
      }
    } else if (kind==='correct') {
      for (let i=0;i<4;i++) {
        burst(ctx,w*(i%2?.75:.25),h*(i<2?.4:.59),radius,(elapsed-i*52)/700,colors[i],false);
      }
    } else lightning(ctx,w,h,elapsed/ms);
    if (elapsed<ms) active.frame=requestAnimationFrame(draw);
  }
  active.frame=requestAnimationFrame(draw);
}
