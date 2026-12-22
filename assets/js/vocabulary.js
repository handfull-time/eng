import {VERSION, GardenError, freeze, nonblank, ordered} from './config.js';
import {shuffle} from './random.js';

/** @typedef {{id:string, order:number, word:string, meaning:string, pos:string, cloze:object}} Item */
const norm = s => s.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');

/** 이보다 후보가 적은 DAY는 교재 전체에서 오답을 뽑아 종류를 늘린다. */
const MIN_CANDIDATES = 6;

/**
 * 뜻이 겹쳐 정답이 둘로 보일 수 있는지 확인한다. 각 뜻의 앞 두 글자를 비교한다.
 * @param {Item} a 단어
 * @param {Item} b 비교할 단어
 * @returns {boolean} 겹치는 뜻이 있으면 true
 */
function similar(a,b) {
  const senses = w => w.meaning.split(',').map(s => norm(s).replace(/^~/,'').trim().slice(0,2));
  const own = senses(a);
  return senses(b).some(sense => own.includes(sense));
}

/** Validate all active books before publishing a read-only index. */
export function createVocabulary(manifest, sources) {
  const books = new Map(), items = new Map(), names = new Map(), owners = new Map();
  const disabled = new Set(manifest.books.filter(m => !m.enabled).map(m => m.id));
  const resolved = new Map(), contexts = new Map();
  for (const meta of manifest.books.filter(m => m.enabled)) {
    const context = {bookId: meta.id, file: meta.file};
    contexts.set(meta.id, context);
    const fail = (code, detail) => { throw new GardenError(code, detail, context); };
    const book = structuredClone(sources.find(b => b?.bookId === meta.id));
    if (!book) fail('BOOK_ID', meta.id);
    if (book.schemaVersion !== VERSION) fail('VERSION', book.schemaVersion);
    if (!nonblank(book.revision)) fail('FIELD', 'revision');
    if (book.revision !== meta.revision) fail('REVISION', book.revision);
    if (book.title !== meta.title || !Array.isArray(book.words)) fail('FIELD', 'title/words');
    const orders = new Set();
    for (const [i, w] of book.words.entries()) {
      const c = w?.cloze;
      if (!w || !['id','word','meaning','example','translation','pronunciation'].every(k => nonblank(w[k]))
          || !ordered(w.order) || !['noun','verb','adjective','adverb'].includes(w.pos)
          || !nonblank(c?.answer) || !nonblank(c.blank) || !Array.isArray(c.distractors)
          || typeof c.reviewed !== 'boolean') fail('FIELD', 'words[' + i + ']');
      if (items.has(w.id) || orders.has(w.order)) fail('DUPLICATE', w.id);
      if (!w.id.startsWith(meta.id + '-') || !/^[a-z][a-z0-9]*-[0-9]{4,}$/.test(w.id))
        fail('BOOK_ID', w.id);
      orders.add(w.order);
      items.set(w.id, w);
      owners.set(w.id, meta.id);
    }
    book.words.sort((a,b) => a.order - b.order);
    books.set(meta.id, freeze(book));
  }
  const all = freeze([...books.values()].flatMap(b => b.words));
  for (const w of all) {
    const name = norm(w.word), context = contexts.get(owners.get(w.id));
    if (!names.has(name)) names.set(name, []);
    names.get(name).push(w);
    const c = w.cloze;
    const seen = new Set([w.id]), labels = new Set([name, norm(c.answer)]);
    const lemmas = new Set(labels), choices = [];
    let reason = null;
    for (const d of c.distractors) {
      if (!nonblank(d?.itemId) || !nonblank(d.form)) throw new GardenError('FIELD', w.id, context);
      const target = items.get(d.itemId);
      if (seen.has(d.itemId)) throw new GardenError('REFERENCE', [w.id,d.itemId], context);
      seen.add(d.itemId);
      if (!target) {
        if (disabled.has(d.itemId.split('-')[0])) {
          reason = 'DISABLED_REFERENCE';
          continue;
        }
        throw new GardenError('REFERENCE', [w.id,d.itemId], context);
      }
      const label = norm(d.form), lemma = norm(target.word);
      if (labels.has(label) || lemmas.has(lemma)) reason = 'DUPLICATE_OPTION';
      labels.add(label);
      lemmas.add(lemma);
      choices.push({...d, item: target});
    }
    if (choices.length < 3) reason ??= 'INSUFFICIENT';
    if (!/^[^_]*____[^_]*$/.test(c.blank) || c.blank.replace('____', () => c.answer) !== w.example)
      reason = 'INVALID_ANSWER';
    if (!c.reviewed) reason = 'UNREVIEWED';
    resolved.set(w.id, freeze({reason, choices, answer: c.answer}));
  }

  /**
   * 무작위 오답 후보를 DAY, 교재, 전체 순으로 낸다. 뜻이 비슷한 단어는 맨 뒤로 미룬다.
   * @param {Item} w 정답 단어
   * @param {string[]} dayIds 같은 DAY의 단어 ID
   * @param {() => number} random 난수 함수
   */
  function* varied(w,dayIds,random) {
    const same = owners.get(w.id), book = books.get(same).words;
    const day = dayIds.filter(key => key !== w.id && owners.get(key) === same).map(key => items.get(key));
    const tiers = [day.length < MIN_CANDIDATES ? book : day,book,all].map(tier => shuffle(tier,random));
    for (const tier of tiers) yield* tier.filter(other => !similar(w,other));
    for (const tier of tiers) yield* tier;
  }

  /** Prefer current DAY, learned IDs, remaining book, then other books. random이 있으면 오답을 섞는다. */
  function meaning(id, {dayIds = [], learnedIds = [], random = null} = {}) {
    const w = items.get(id);
    if (!w) throw new GardenError('SCOPE', id);
    const words = new Set([norm(w.word)]), meanings = new Set([norm(w.meaning)]);
    const choices = [], same = owners.get(id);
    function* pool() {
      for (const ids of [dayIds, learnedIds])
        for (const key of ids) if (owners.get(key) === same) yield items.get(key);
      yield* books.get(same).words;
      yield* all;
    }
    for (const other of random ? varied(w,dayIds,random) : pool()) {
      const word = norm(other.word), gloss = norm(other.meaning);
      if (words.has(word) || meanings.has(gloss)) continue;
      words.add(word);
      meanings.add(gloss);
      choices.push(other);
      if (choices.length === 3) break;
    }
    return freeze({choices, reason: choices.length < 3 ? 'INSUFFICIENT' : null});
  }

  return Object.freeze({
    all, count: all.length, uniqueCount: names.size,
    books: freeze([...books.values()]), book: id => books.get(id),
    item: id => items.get(id), owner: id => owners.get(id),
    byWord: word => freeze(names.get(norm(word)) ?? []),
    search(query = '', pos) {
      const term = norm(query);
      return freeze(all.filter(w => (!pos || pos === w.pos)
        && [w.word,w.meaning].some(s => norm(s).includes(term))));
    },
    cloze: id => resolved.get(id), meaning,
  });
}
