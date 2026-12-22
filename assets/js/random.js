/**
 * 배열을 복사해 고르게 섞는다.
 * @template T
 * @param {T[]} values 원본 배열
 * @param {() => number} [random] 0 이상 1 미만 난수 함수
 * @returns {T[]} 섞은 새 배열
 */
export function shuffle(values,random=Math.random) {
  const copy=[...values];
  for (let i=copy.length-1;i>0;i--) {
    const j=Math.floor(random()*(i+1));
    [copy[i],copy[j]]=[copy[j],copy[i]];
  }
  return copy;
}

/**
 * 문자열마다 정해진 난수열을 만든다. 끝 글자만 달라도 전혀 다른 값이 나온다.
 * 같은 문제를 다시 열면 같은 보기가 나와야 하므로 Math.random을 쓰지 않는다.
 * @param {string} key 문제 식별 문자열
 * @returns {() => number} 0 이상 1 미만 난수 함수
 */
export function seededRandom(key) {
  let state=2166136261;
  for (const letter of key) state=Math.imul(state^letter.codePointAt(0),16777619);
  return ()=>{
    state=(state+0x6d2b79f5)|0;
    let mixed=Math.imul(state^(state>>>15),state|1);
    mixed^=mixed+Math.imul(mixed^(mixed>>>7),mixed|61);
    return ((mixed^(mixed>>>14))>>>0)/4294967296;
  };
}

/**
 * 정답이 놓일 자리를 정한다. 바로 앞 순번과 같은 자리는 나오지 않는다.
 * @param {string} key 세션과 회차 식별 문자열
 * @param {number} position 0부터 시작하는 문제 순번
 * @param {number} count 보기 수
 * @returns {number} 0부터 시작하는 자리
 */
export function answerSlot(key,position,count=4) {
  const random=seededRandom(key+':slots');
  let slot=Math.floor(random()*count);
  for (let i=0;i<position;i++) slot=(slot+1+Math.floor(random()*(count-1)))%count;
  return slot;
}

/**
 * 오답 사이의 정해진 자리에 정답을 넣는다.
 * @template T
 * @param {T} answer 정답
 * @param {T[]} others 섞은 오답
 * @param {number} slot 정답 자리
 * @returns {T[]} 보기 목록
 */
export function placeAnswer(answer,others,slot) {
  return [...others.slice(0,slot),answer,...others.slice(slot)];
}
