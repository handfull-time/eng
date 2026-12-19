const messages = {
  OFF:'화면 유지가 꺼졌습니다.', HIDDEN:'화면으로 돌아오면 다시 시도합니다.',
  REQUESTING:'화면 유지를 요청했습니다.', ACTIVE:'화면 유지 요청이 적용됐습니다.',
  INSECURE:'화면 유지에는 보안 연결이 필요합니다.', UNSUPPORTED:'화면 유지를 지원하지 않습니다.',
  DENIED:'화면을 유지할 수 없습니다. 기기 설정을 확인하세요.',
  RELEASED:'기기가 화면 유지를 해제했습니다. 다시 시도할 수 있습니다.',
  RELEASE_FAILED:'화면 유지 해제를 확인하지 못했습니다.', DISPOSED:'화면 유지 제어기가 종료됐습니다.',
};

/** Maintain intent independently of the current sentinel. Never poll for a lock. */
export function createWakeLock({nav = globalThis.navigator, doc = globalThis.document,
  secure = globalThis.isSecureContext} = {}) {
  const supported = typeof nav?.wakeLock?.request === 'function';
  const listeners = new Set();
  let wanted = false, disposed = false, generation = 0;
  let handle, pending, releasing, detail, code = 'OFF';
  const visible = () => !!doc && !doc.hidden && (!doc.visibilityState || doc.visibilityState === 'visible');
  const status = () => ({code,message:messages[code],detail,supported,wanted,
    active:!!handle && !handle.released, retryable:['DENIED','RELEASED','RELEASE_FAILED'].includes(code)});
  function publish(next, error) {
    code = next;
    detail = error;
    for (const fn of listeners) {
      try { fn(status()); } catch (e) { console.error(e); }
    }
    return status();
  }
  function onRelease() {
    if (!handle) return;
    handle.removeEventListener('release',onRelease);
    handle = null;
    if (!disposed) publish(wanted ? (visible() ? 'RELEASED' : 'HIDDEN') : 'OFF');
  }
  async function release(sentinel) {
    try {
      await sentinel.release();
      if (handle === sentinel) onRelease();
    } catch (error) {
      if (!sentinel.released && !disposed) {
        handle = sentinel;
        sentinel.addEventListener('release',onRelease);
      }
      publish('RELEASE_FAILED',error);
    }
  }
  function relinquish() {
    if (releasing) return releasing;
    if (!handle) return Promise.resolve(status());
    const old = handle;
    old.removeEventListener('release',onRelease);
    handle = null;
    releasing = release(old).then(status).finally(() => { releasing = null; });
    return releasing;
  }
  function acquire() {
    if (disposed || !wanted || !visible()) return Promise.resolve(status());
    if (!secure) return Promise.resolve(publish('INSECURE'));
    if (!supported) return Promise.resolve(publish('UNSUPPORTED'));
    if (releasing) return releasing.then(acquire);
    if (handle && !handle.released) return Promise.resolve(publish('ACTIVE'));
    if (pending) return pending;
    const token = generation;
    pending = Promise.resolve().then(async () => {
      if (generation !== token) return;
      try {
        const candidate = await nav.wakeLock.request('screen');
        if (generation !== token || !visible() || disposed || !wanted) {
          await release(candidate);
          return;
        }
        handle = candidate;
        handle.addEventListener('release',onRelease);
        if (handle.released) onRelease();
        else publish('ACTIVE');
      } catch (error) {
        if (generation === token) publish('DENIED',error);
      }
    }).then(() => {
      pending = null;
      // Only a new explicit intent or visibility transition permits a fresh request.
      if (generation !== token && wanted && visible() && !disposed) return acquire();
      return status();
    });
    publish('REQUESTING');
    return pending;
  }
  function sync() {
    if (wanted && visible()) return acquire();
    generation++;
    publish(disposed ? 'DISPOSED' : wanted ? 'HIDDEN' : 'OFF');
    return relinquish();
  }
  doc?.addEventListener('visibilitychange',sync);
  return Object.freeze({
    status,
    subscribe(fn) {
      if (!disposed) listeners.add(fn);
      fn(status());
      return () => listeners.delete(fn);
    },
    setWanted(value) {
      if (disposed) return Promise.resolve(status());
      wanted = value === true;
      return sync();
    },
    retry:acquire,
    dispose() {
      disposed = true;
      wanted = false;
      doc?.removeEventListener('visibilitychange',sync);
      const done = sync();
      listeners.clear();
      return done;
    },
  });
}
