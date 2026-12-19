export const VERSION = '1.0.0';
export const DEFAULT_SIZE = 10;
export const SIZES = Object.freeze([5,10,15,20,25]);
export const MANIFEST = new URL('../../data/manifest.json', import.meta.url).href;

const messages = {
  MANIFEST_MISSING: '교재 목록 파일을 찾을 수 없습니다.',
  BOOK_MISSING: '교재 파일을 찾을 수 없습니다.',
  HTTP: '서버 응답을 확인해 주세요.',
  NETWORK: '네트워크 연결을 확인해 주세요.',
  FILE: '로컬 HTTP 서버에서 실행해 주세요.',
  JSON: 'JSON을 읽을 수 없습니다.',
  VERSION: '지원하지 않는 데이터 버전입니다.',
  FIELD: '필수 데이터가 없거나 형식이 잘못되었습니다.',
  BOOK_ID: '교재 ID가 일치하지 않습니다.',
  DUPLICATE: 'ID 또는 순서가 중복되었습니다.',
  REFERENCE: '보기 참조가 잘못되었습니다.',
  REVISION: '교재 개정 정보가 다릅니다.',
  CANCELLED: '요청이 취소되었습니다.',
  NO_ACTIVE: '활성 교재가 없습니다.',
  EMPTY_BOOK: '교재에 학습 항목이 없습니다.',
  SCOPE: '선택한 학습 범위를 확인해 주세요.',
};

/** UI에는 message, 진단에는 code와 detail을 사용한다. */
export class GardenError extends Error {
  constructor(code, detail, {bookId, file} = {}) {
    super(messages[code]);
    this.name = 'GardenError';
    Object.assign(this, {code, detail, bookId, file,
      retryable: ['HTTP','NETWORK','REVISION','CANCELLED','MANIFEST_MISSING','BOOK_MISSING'].includes(code)});
  }
}

/** 내부에서 만든 JSON 전용 불변 스냅샷. */
export function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

export const nonblank = v => typeof v === 'string' && v.trim().length > 0;
export const ordered = v => Number.isSafeInteger(v) && v > 0;
