import {KEY,FOCUS,SLIDE,requireValid} from './storage.js';
import {DEV_KEY,devStorage} from './garden.js';
import {exportLegacy,previewMigration} from './migration.js';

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

/** Capture originals before preview. Only commit the exact preview the user reviewed. */
export function migrationFlow(store) {
  const backup=exportLegacy(store);
  const originals=JSON.parse(backup).originals;
  return {backup,preview(mapping){
    const p=previewMigration(store,mapping);
    const current=JSON.parse(p.backup).originals;
    requireValid([FOCUS,SLIDE].every(k=>originals[k]===current[k]),'originals','STALE');
    return {reports:p.reports,commit(approve=false){
      requireValid(approve===true,'migration','APPROVAL');
      return p.commit();
    }};
  }};
}
