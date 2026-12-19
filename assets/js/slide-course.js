// Persisted activity IDs 1–7 belong to the original course. Never renumber them.
export const REVERSE=8, MIXED=9, CONTINUOUS=7;
export const course=Object.freeze([1,2,3,REVERSE,4,6,5,MIXED]);
export const activities=Object.freeze([...course,CONTINUOUS]);
export const names=Object.freeze({
  1:'단어 익히기',2:'듣고 뜻 떠올리기',3:'영어 → 뜻 선택',
  [REVERSE]:'뜻 → 영단어 선택',4:'스펠링 조합',6:'영어로 말하기',
  5:'예문 빈칸 완성',[MIXED]:'종합 복습',[CONTINUOUS]:'연속 듣기',
});

/** Resolve presentation order independently of stored session identifiers. */
export function stageTitle(id) {
  const position=course.indexOf(id);
  return (position<0?'별도 연습':(position+1)+'단계')+' · '+names[id];
}

export function nextActivity(id) {
  const position=course.indexOf(id);
  return position<0?undefined:course[position+1];
}
