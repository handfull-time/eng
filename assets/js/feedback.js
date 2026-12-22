/** 효과 세기 선택지. 끄기에서도 정답·오답 띠는 필수 정보로 남긴다. */
export const effectLevels=Object.freeze([['full','화려하게'],['simple','간단하게'],['off','끄기']]);

/** 채점 뒤 다음 동작까지의 시간(ms). mark와 speech는 효과음이 끝난 뒤 발음이 나오게 하는 여유다. */
export const pace=Object.freeze({mark:600,speech:600,correct:1000,wrong:1800});

/**
 * 기기 전용 효과 설정을 검증한다. 손상된 값은 기본값으로 바꾼다.
 * @param {object} [input] 저장된 설정
 * @returns {{level:string,sound:boolean}} 효과 세기와 효과음 사용 여부
 */
export function effectSettings(input) {
  return {
    level:effectLevels.some(([name])=>name===input?.level)?input.level:'full',
    sound:input?.sound!==false
  };
}

/**
 * 채점 순서대로 연속 정답을 센다. 도움을 받은 정답은 콤보를 유지만 한다.
 * @param {{outcome:string,assisted:boolean}[]} answers 채점 결과 목록
 * @returns {{count:number,gained:boolean}} 현재 콤보와 마지막 답의 증가 여부
 */
export function combo(answers) {
  let count=0,gained=false;
  for (const {outcome,assisted} of answers) {
    gained=outcome==='correct' && !assisted;
    if (gained) count++;
    else if (outcome!=='correct') count=0;
  }
  return {count,gained};
}

/**
 * 저장된 퀴즈 기록에서 콤보를 계산한다. 이어 풀어도 값이 같다.
 * @param {object} record 퀴즈 세션 기록
 * @param {object} events 저장된 학습 이벤트
 * @returns {{count:number,gained:boolean}} 콤보 상태
 */
export function quizCombo(record,events) {
  const id=record.snapshot.sessionId;
  const missed=new Set(Object.keys(events).filter(key=>key.startsWith(id+':') && key.includes(':miss:'))
    .map(key=>key.slice(0,key.indexOf(':miss:'))));
  return combo(Array.from({length:record.position},(_,i)=>{
    const token=id+':'+i;
    return {outcome:events[token]?.outcome,assisted:missed.has(token) || !!events[token+':hint']};
  }));
}

/**
 * 슬라이드 상태에서 콤보를 계산한다.
 * @param {object} state slideState 결과
 * @returns {{count:number,gained:boolean}} 콤보 상태
 */
export function slideCombo(state) {
  const turns=[...state.history,...(state.current?.answer?[state.current]:[])];
  return combo(turns.map(t=>({outcome:t.answer ?? 'skip',assisted:t.hintCount>0})));
}

/**
 * 특별 효과가 나오는 콤보인지 확인한다. 3은 새싹, 5의 배수는 꽃이다.
 * @param {{count:number,gained:boolean}} value 콤보 상태
 * @returns {string|null} sprout, bloom 또는 없음
 */
export function milestone({count,gained}) {
  if (!gained || !count) return null;
  if (count%5===0) return 'bloom';
  return count===3?'sprout':null;
}

/**
 * 결과 띠 문구를 만든다.
 * @param {string} outcome correct 또는 wrong
 * @param {string} answer 정답 표시 문자열
 * @param {number} count 표시할 콤보. 2 미만은 생략한다.
 * @returns {string} 띠 문구
 */
export function verdictText(outcome,answer,count=0) {
  if (outcome==='wrong') return '오답입니다 · 정답은 '+answer;
  return '정답입니다'+(count>=2?' · '+count+'연속':'');
}
