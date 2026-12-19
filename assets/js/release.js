import {KEY,FOCUS,SLIDE,requireValid} from './storage.js';
import {DEV_KEY,devStorage} from './garden.js';

export const rehearsalPrefix='word-garden-rehearsal-10:';

/** Bind a static release channel to an injected storage port, never to a URL. */
export function storagePort(channel,storage) {
  if(channel==='development') return {key:DEV_KEY,storage:devStorage(storage)};
  requireValid(channel==='rehearsal'||channel==='production','channel');
  const prefix=channel==='rehearsal'?rehearsalPrefix:'';
  return {key:prefix+KEY,storage:{
    getItem(key){
      requireValid([KEY,FOCUS,SLIDE].includes(key),key);
      return storage.getItem(prefix+key);
    },
    setItem(key,value){
      requireValid(key===KEY,key,'READ_ONLY');
      storage.setItem(prefix+KEY,value);
    },
  }};
}
