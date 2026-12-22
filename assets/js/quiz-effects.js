const colors=['#ffbf26','#ff5384','#00bdaa','#6653ff','#ff7334','#1598ff'];
const duration={correct:860,sprout:900,bloom:1200,retry:1100,perfect:3400};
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

/**
 * 잎이나 꽃잎이 가운데에서 퍼져 떨어지는 모습을 그린다.
 * @param {CanvasRenderingContext2D} ctx 캔버스
 * @param {number} w 너비
 * @param {number} h 높이
 * @param {number} t 0~1 진행률
 * @param {boolean} bloom 꽃잎이면 true, 새싹 잎이면 false
 */
function petals(ctx,w,h,t,bloom) {
  const count=bloom?46:16;
  const reach=Math.min(w*.48,bloom?460:200);
  const tones=bloom?['#ff8fb1','#ffb7cd','#ffd25d','#f96187']:['#23996c','#70be4d'];
  const spread=1-(1-t)**2;
  ctx.globalAlpha=Math.min(1,(1-t)*2.5);
  for (let i=0;i<count;i++) {
    const angle=i*2.4;
    const distance=reach*(.35+.65*((i*7)%count)/count)*spread;
    ctx.save();
    ctx.translate(w/2+Math.cos(angle)*distance,h*.45+Math.sin(angle)*distance*.6+h*.2*t*t);
    ctx.rotate(angle+t*4);
    ctx.fillStyle=tones[i%tones.length];
    ctx.beginPath();
    ctx.ellipse(0,0,bloom?10:8,bloom?6:4,0,0,Math.PI*2);
    ctx.fill();
    ctx.restore();
  }
  ctx.globalAlpha=1;
}

/**
 * 조작을 막지 않는 짧은 효과. 동작 줄이기와 간단하게에서는 글자만 보여 준다.
 * @param {string} kind correct, sprout, bloom, retry, perfect
 * @param {{level?:string,count?:number}} [options] 효과 세기와 콤보 수
 */
export function showEffect(kind,{level='full',count=0}={}) {
  clearEffect();
  if (level==='off') return;
  if (level==='simple' && !['retry','perfect'].includes(kind)) return;
  const plant={sprout:'20%',bloom:'80%'}[kind];
  const layer=document.createElement('div');
  layer.className='quiz-effect '+kind;
  layer.setAttribute('role','status');
  const badge=document.createElement('strong');
  badge.textContent=plant?count+'연속!':kind==='perfect'?'100% 만점!':kind==='retry'?'오답':'정답';
  if (plant) {
    const art=document.createElement('span');
    art.className='plant-art';
    art.style.backgroundPositionX=plant;
    art.setAttribute('aria-hidden','true');
    badge.prepend(art);
  }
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
  if (reduced || level!=='full' || kind==='retry') return;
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
    } else petals(ctx,w,h,Math.min(1,elapsed/ms),kind==='bloom');
    if (elapsed<ms) active.frame=requestAnimationFrame(draw);
  }
  active.frame=requestAnimationFrame(draw);
}
