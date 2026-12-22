import {createLoader} from './assets/js/data-loader.js';
import {APP_VERSION,cachePrefix} from './assets/js/pwa-version.js';

const scope=self.registration.scope;
const prefix=cachePrefix(scope);
const name=prefix+APP_VERSION;
const shell=[
  'assets/css/plants.svg',
  'assets/js/gestures.js',
  'index.html','garden.html','manifest.webmanifest','assets/css/design.css','assets/css/external-guide.css',
  ...['favicon.ico','favicon.svg','favicon-16x16.png','favicon-32x32.png','apple-touch-icon.png']
    .map(file=>'assets/icons/'+file),
  ...['180','192','512','maskable'].map(size=>'assets/icons/garden-'+size+'.png'),
  ...['garden.css','dashboard.css','tailwind.css','landscape.svg','fonts/LexendVariable.woff2',
    'fonts/PretendardVariable.woff2','fonts/CharisSIL-Regular.woff2'].map(file=>'assets/css/'+file),
  ...['analytics','app','auto-study','backup','channel','chime','config','continuation','dashboard','data-loader','feedback','garden','learning-scope','learning-session',
    'pwa','pwa-version','quiz-effects','random','reading','release','review','slide-controller','slide-course',
    'slide-session','slide-view','speech','storage','vocabulary','wake-lock'].map(file=>'assets/js/'+file+'.js')
];

/** Validate the complete vocabulary before publishing a single cache batch. */
async function install() {
  // A release must never overwrite resources used by a running version.
  if (self.registration.active && await caches.has(name)) throw Error('Increment APP_VERSION');
  const files=new Map();
  async function download(url,options) {
    const response=await fetch(url,{...options,cache:'reload',redirect:'error'});
    if (!response.ok || (!url.endsWith('.html') && response.headers.get('content-type')?.includes('text/html')))
      throw Error('Invalid resource '+url);
    files.set(url,response);
    return response.clone();
  }
  await Promise.all([
    createLoader({fetcher:download}).loadAll(),
    ...shell.map(path=>download(new URL(path,scope).href))
  ]);
  const cache=await caches.open(name);
  try {
    await Promise.all([...files].map(([url,response])=>cache.put(url,response)));
    await cache.put(new URL('.offline-files',scope),Response.json([...files.keys()]));
  } catch (error) {
    await caches.delete(name);
    throw error;
  }
}
self.addEventListener('install',event=>event.waitUntil(install()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for (const key of await caches.keys()) {
    if (key.startsWith(prefix) && key!==name) await caches.delete(key);
  }
  await self.clients.claim();
})()));
self.addEventListener('message',event=>{
  if (event.data==='apply-update') event.waitUntil(self.skipWaiting());
});
self.addEventListener('fetch',event=>{
  const request=event.request;
  if (request.method!=='GET' || !request.url.startsWith(scope) || request.headers.has('range')) return;
  const url=new URL(request.url);
  url.search='';
  url.hash='';
  if (url.href===scope) url.pathname+='index.html';
  const path=url.href.slice(scope.length);
  if (!shell.includes(path) && !/^data\/(manifest|books\/[A-Za-z0-9_-]+)\.json$/.test(path)) return;
  event.respondWith((async()=>{
    const hit=await caches.match(url.href,{cacheName:name});
    return hit || fetch(request);
  })());
});
