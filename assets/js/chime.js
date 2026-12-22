import {milestone} from './feedback.js';

const scale=[523.25,587.33,659.25,698.46,783.99,880,987.77,1046.5];
let context,playing=[];

/**
 * 재생할 음을 계산한다. 콤보가 이어지면 한 음씩 높아진다.
 * @param {boolean} correct 정답 여부
 * @param {{count:number,gained:boolean}} value 콤보 상태
 * @returns {{frequency:number,at:number}[]} 주파수와 시작 시각(초)
 */
export function chimeNotes(correct,value) {
  if (!correct) return [{frequency:246.94,at:0},{frequency:196,at:.1}];
  const step=value.gained?Math.min(value.count,scale.length)-1:0;
  const ratios=milestone(value)?[1,1.25,1.5]:[1,1.5];
  return ratios.map((ratio,i)=>({frequency:scale[step]*ratio,at:i*.08}));
}

/** 남은 효과음을 즉시 끊는다. 단어 발음이 시작될 때 호출한다. */
export function stopChime() {
  for (const tone of playing) {
    try { tone.stop(); } catch { /* 이미 끝난 음은 넘어간다. */ }
    tone.disconnect();
  }
  playing=[];
}

/**
 * 짧은 효과음을 합성한다. 지원하지 않거나 차단된 기기에서는 조용히 넘어간다.
 * @param {boolean} correct 정답 여부
 * @param {{count:number,gained:boolean}} value 콤보 상태
 */
export function playChime(correct,value) {
  const Context=globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (!Context) return;
  stopChime();
  try {
    context??=new Context();
    if (context.state!=='running') context.resume().catch(()=>{});
    for (const {frequency,at} of chimeNotes(correct,value)) {
      const tone=context.createOscillator(),volume=context.createGain();
      const start=context.currentTime+at;
      tone.type=correct?'sine':'triangle';
      tone.frequency.value=frequency;
      volume.gain.setValueAtTime(.0001,start);
      volume.gain.exponentialRampToValueAtTime(correct?.16:.1,start+.012);
      volume.gain.exponentialRampToValueAtTime(.0001,start+.17);
      tone.connect(volume).connect(context.destination);
      playing.push(tone);
      tone.start(start);
      tone.stop(start+.18);
    }
  } catch { /* 효과음 실패가 채점을 막지 않게 한다. */ }
}
