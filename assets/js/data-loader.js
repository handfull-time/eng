import {MANIFEST, VERSION, GardenError, nonblank, ordered, freeze} from './config.js';
import {createVocabulary} from './vocabulary.js';

const cancelled = () => new GardenError('CANCELLED');

/** Share one operation. Only the last departing subscriber cancels the transport. */
function shared(run) {
  let current;
  function clear() {
    const old = current;
    current = undefined;
    old?.controller.abort();
  }
  function get(signal) {
    if (signal?.aborted) return Promise.reject(cancelled());
    if (!current) {
      const job = {controller: new AbortController(), users: 0};
      current = job;
      job.promise = run(job.controller.signal).then(value => {
        job.done = true;
        return value;
      }, error => {
        if (current === job) current = undefined;
        throw error;
      });
    }
    const job = current;
    job.users++;
    return new Promise((resolve,reject) => {
      let finished = false;
      function finish(fn, value) {
        if (finished) return;
        finished = true;
        signal?.removeEventListener('abort', abort);
        job.controller.signal.removeEventListener('abort', abort);
        fn(value);
        if (!--job.users && !job.done && current === job) clear();
      }
      function abort() { finish(reject, cancelled()); }
      signal?.addEventListener('abort', abort, {once:true});
      job.controller.signal.addEventListener('abort', abort, {once:true});
      job.promise.then(v => finish(resolve,v), e => finish(reject,e));
    });
  }
  return {get, clear};
}

/** @typedef {{id:string,title:string,revision:string,enabled:boolean,file:string,order:number}} BookMeta */

/** Create an isolated manifest and validated catalog cache. */
export function createLoader({url = MANIFEST, fetcher = globalThis.fetch} = {}) {
  const base = new URL(url, MANIFEST);
  async function read(path, signal, bookId) {
    const context = {file: path.href, bookId};
    if (path.protocol === 'file:') throw new GardenError('FILE', path.href, context);
    let response;
    try {
      response = await fetcher(path.href, {signal, cache:'no-store', redirect:'error'});
    } catch (error) {
      if (signal.aborted || error.name === 'AbortError') throw cancelled();
      throw new GardenError('NETWORK', error, context);
    }
    if (!response.ok) {
      const missing = bookId ? 'BOOK_MISSING' : 'MANIFEST_MISSING';
      throw new GardenError(response.status === 404 ? missing : 'HTTP', response.status, context);
    }
    let data;
    try { data = await response.json(); }
    catch (error) { throw new GardenError('JSON', error, context); }
    if (!nonblank(data?.schemaVersion)) throw new GardenError('FIELD','schemaVersion',context);
    if (data.schemaVersion !== VERSION) throw new GardenError('VERSION',data.schemaVersion,context);
    return data;
  }

  const manifest = shared(async signal => {
    const raw = await read(base, signal);
    const ids = new Set(), orders = new Set(), files = new Set();
    if (!Array.isArray(raw.books)) throw new GardenError('FIELD','books',{file:base.href});
    for (const [i,m] of raw.books.entries()) {
      const context = {file:base.href,bookId:m?.id};
      if (!m || !['id','title','description','file','revision'].every(k => nonblank(m[k]))
          || !/^[a-z][a-z0-9]*$/.test(m.id) || !ordered(m.order) || typeof m.enabled !== 'boolean'
          || !/^(?:\.\/)?books\/[A-Za-z0-9_-]+\.json$/.test(m.file))
        throw new GardenError('FIELD','books[' + i + ']',context);
      const path = new URL(m.file,base).href;
      if (ids.has(m.id) || orders.has(m.order) || files.has(path))
        throw new GardenError('DUPLICATE',m.id,context);
      ids.add(m.id);
      orders.add(m.order);
      files.add(path);
    }
    if (!raw.books.some(m => m.enabled)) throw new GardenError('NO_ACTIVE','books',{file:base.href});
    return freeze({...raw, books:[...raw.books].sort((a,b) => a.order-b.order)});
  });

  const catalog = shared(async signal => {
    for (let attempt = 0; ; attempt++) {
      const meta = await manifest.get(signal);
      if (signal.aborted) throw cancelled();
      const group = new AbortController();
      const stop = () => group.abort();
      signal.addEventListener('abort', stop, {once:true});
      try {
        const books = await Promise.all(meta.books.filter(m => m.enabled).map(async m => {
          const path = new URL(m.file, base);
          const data = await read(path, group.signal, m.id);
          if (data.bookId !== m.id)
            throw new GardenError('BOOK_ID', data.bookId, {bookId:m.id,file:path.href});
          return data;
        }));
        if (signal.aborted) throw cancelled();
        return createVocabulary(meta, books);
      } catch (error) {
        stop();
        if (signal.aborted || error.code !== 'REVISION') throw error;
        manifest.clear();
        if (attempt) throw error;
      } finally {
        signal.removeEventListener('abort', stop);
      }
    }
  });

  return Object.freeze({
    async list(signal) {
      return freeze((await manifest.get(signal)).books.filter(m => m.enabled));
    },
    loadAll: catalog.get,
    async loadBook(bookId, signal) {
      const book = (await catalog.get(signal)).book(bookId);
      if (!book) throw new GardenError('BOOK_ID',bookId,{bookId});
      return book;
    },
    invalidate() { catalog.clear(); manifest.clear(); },
  });
}
