import {DEFAULT_SIZE, SIZES, freeze, GardenError, ordered} from './config.js';

function checkSize(size) {
  if (!SIZES.includes(size)) throw new GardenError('SCOPE', {size});
}

/** Partition one book without changing its source order. */
export function makeDays(book, size = DEFAULT_SIZE) {
  checkSize(size);
  const words = [...book.words].sort((a,b) => a.order - b.order);
  const days = [];
  for (let i = 0; i < words.length; i += size) {
    const part = words.slice(i, i + size);
    const first = part[0], last = part.at(-1), day = days.length + 1;
    days.push({day, label:'DAY ' + String(day).padStart(2,'0'), bookId:book.bookId,
      size, revision:book.revision, count:part.length, ids:part.map(w => w.id),
      firstId:first.id, lastId:last.id, firstWord:first.word, lastWord:last.word});
  }
  return freeze(days);
}

/** @typedef {{type:'day'|'book'|'all'|'ids', bookId?:string, day?:number, size?:number, ids?:string[]}} Selection */

/** Resolve a Selection to a frozen list of IDs and source revisions. */
export function resolveScope(index, {type = 'day', bookId, day = 1, size = DEFAULT_SIZE, ids} = {}) {
  checkSize(size);
  let days = [], selected, bookIds, number = null;
  if (type === 'book' || type === 'day') {
    const book = index.book(bookId);
    if (!book) throw new GardenError('BOOK_ID', bookId, {bookId});
    days = makeDays(book, size);
    bookIds = [bookId];
    if (type === 'book') selected = book.words.map(w => w.id);
    else {
      if (!ordered(day) || day > Math.max(1,days.length)) throw new GardenError('SCOPE',{day});
      number = days.length ? day : null;
      selected = days[day-1]?.ids ?? [];
    }
  } else if (type === 'all') {
    selected = index.all.map(w => w.id);
    bookIds = index.books.map(b => b.bookId);
  } else if (type === 'ids' && Array.isArray(ids)) {
    selected = [...new Set(ids)];
    for (const id of selected) if (!index.item(id)) throw new GardenError('SCOPE', id);
    bookIds = [...new Set(selected.map(index.owner))];
  } else throw new GardenError('SCOPE', type);
  const revisions = Object.fromEntries(bookIds.map(id => [id,index.book(id).revision]));
  return freeze({type, bookIds, revisions, size, days, day:number, ids:selected,
    count:selected.length, canStart:selected.length > 0,
    reason:selected.length ? null : days.length === 0 && ['day','book'].includes(type) ? 'EMPTY_BOOK' : 'EMPTY_SCOPE'});
}

/** Commit only the latest complete selection. Failed changes keep the previous pair. */
export function createScopeManager(loader) {
  let current, pending;
  async function select(selection, signal) {
    const input = structuredClone(selection);
    if (input.size === undefined) input.size = current?.scope.size ?? DEFAULT_SIZE;
    const request = new AbortController();
    const previous = pending;
    pending = request;
    const cancel = () => request.abort();
    if (signal?.aborted) cancel();
    signal?.addEventListener('abort', cancel, {once:true});
    try {
      const loading = loader.loadAll(request.signal);
      previous?.abort();
      const index = await loading;
      if (request !== pending || request.signal.aborted) throw new GardenError('CANCELLED');
      const scope = resolveScope(index,input);
      current = Object.freeze({scope,index});
      return current;
    } finally {
      signal?.removeEventListener('abort',cancel);
      if (pending === request) pending = undefined;
    }
  }
  return Object.freeze({
    select, get current() { return current; },
    cancel() { pending?.abort(); },
    setSize(size) {
      checkSize(size);
      const s = current?.scope;
      if (!s) throw new GardenError('SCOPE','no selection');
      return select({type:s.type, bookId:s.bookIds[0], ids:s.ids, size});
    },
  });
}
