import {APP_VERSION,cachePrefix} from './pwa-version.js';

const root=new URL('../../',import.meta.url);
const $=id=>document.getElementById(id);
const home=$('app-info');
let registration,promptEvent,applying=false,ready=false;

/** Mirror the connection separately from the result of the offline download. */
function connection() {
  document.body.classList.toggle('offline',!navigator.onLine);
  if (!home) return;
  $('connection').textContent=(!navigator.onLine?'오프라인': '온라인')+
    (ready?' · 저장 완료':'');
  $('check').disabled=!navigator.onLine || !registration;
}

/** Inspect the installed cache without creating or deleting caches. */
async function inspect() {
  if (!home) return;
  const key=cachePrefix(root.href)+APP_VERSION;
  const match=url=>caches.match(url,{cacheName:key});
  try {
    const inventory=await match(new URL('.offline-files',root));
    const response=await match(new URL('data/manifest.json',root));
    if (!inventory || !response) throw Error();
    const savedFiles=new Set((await (await caches.open(key)).keys()).map(r=>r.url));
    const catalog=await response.json();
    const rows=[];
    let complete=(await inventory.json()).every(url=>savedFiles.has(url));
    for (const book of catalog.books.filter(b=>b.enabled)) {
      const saved=savedFiles.has(new URL(book.file,response.url).href);
      const p=document.createElement('p');
      p.textContent=book.title+' · '+(saved?'저장 완료':'저장 필요');
      rows.push(p);
      if (!saved) complete=false;
    }
    $('books').replaceChildren(...rows);
    ready=complete && !!registration?.active;
  } catch {
    ready=false;
  }
  $('storage-state').textContent=ready?'오프라인 학습 준비 완료':
    registration?.installing?'학습 자료를 저장하고 있습니다.':'저장을 확인할 수 없습니다. 연결과 저장 공간을 확인하세요.';
  connection();
}

function installed() {
  promptEvent=null;
  $('install').hidden=true;
  $('guide').textContent='Word Garden을 홈 화면에서 실행할 수 있습니다.';
}

/** Announce waiting releases on the home page only, never interrupt study. */
function offerUpdate() {
  if (!home || !registration.waiting) return;
  $('update').hidden=false;
  $('message').textContent='';
  $('manage').textContent='업데이트 가능';
  if (!home.open && !document.hidden && !document.querySelector('#external-guide')) home.showModal();
}
function track(worker) {
  if (!worker || !home) return;
  worker.addEventListener('statechange',()=>{
    if (worker.state==='installed') offerUpdate();
    if (worker.state==='activated') inspect();
    if (worker.state==='redundant') {
      $('message').textContent='설치하지 못했습니다. 연결과 저장 공간을 확인한 뒤 다시 시도하세요.';
      inspect();
    }
  });
}

if (home) {
  $('version').textContent='v'+APP_VERSION;
  $('manage').onclick=()=>{home.showModal();inspect();};
  $('close-info').onclick=$('later').onclick=()=>home.close();
  if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) installed();
  window.addEventListener('appinstalled',installed);
  window.addEventListener('beforeinstallprompt',event=>{
    event.preventDefault();
    promptEvent=event;
    $('install').hidden=false;
  });
  $('install').onclick=async()=>{
    const event=promptEvent;
    if (!event) return;
    promptEvent=null;
    $('install').hidden=true;
    try {await event.prompt();} catch { $('message').textContent='브라우저 메뉴에서 설치해 주세요.'; }
  };
  $('check').onclick=async()=>{
    $('check').disabled=true;
    $('message').textContent='새 버전을 확인하고 있습니다.';
    try {
      await registration.update();
      if (registration.waiting) offerUpdate();
      else $('message').textContent=registration.installing?'새 버전을 저장하고 있습니다.':'최신 버전입니다.';
    } catch { $('message').textContent='확인할 수 없습니다. 인터넷 연결을 확인하세요.'; }
    finally { connection(); }
  };
  $('apply').onclick=()=>{
    if (!registration.waiting) return location.reload();
    applying=true;
    $('apply').disabled=true;
    registration.waiting.postMessage('apply-update');
  };
}

/** Restrict the registration to this project, including GitHub Pages subpaths. */
async function register() {
  if (!isSecureContext || !navigator.serviceWorker) {
    if (home) $('storage-state').textContent='HTTPS와 서비스 워커를 지원하는 브라우저에서 오프라인 학습을 사용할 수 있습니다.';
    return;
  }
  navigator.serviceWorker.addEventListener('controllerchange',()=>{
    if (applying) location.reload();
    else if (home) {
      if (!$('update').hidden) {
        $('update').hidden=true;
        $('manage').textContent='앱 설치 및 관리';
        $('message').textContent='새 버전이 적용됐습니다. 첫 화면을 새로고침하세요.';
      }
      inspect();
    }
  });
  try {
    registration=await navigator.serviceWorker.register(new URL('sw.js',root),{
      scope:root.href,type:'module',updateViaCache:'none'
    });
    registration.addEventListener('updatefound',()=>track(registration.installing));
    track(registration.installing);
    offerUpdate();
    await inspect();
  } catch {
    if (home) $('storage-state').textContent='오프라인 설치에 실패했습니다. 연결 후 새로고침해 주세요.';
  }
}
window.addEventListener('online',connection);
window.addEventListener('offline',connection);
connection();
if (window.top===window.self) {
  if (/KAKAOTALK/i.test(navigator.userAgent)) showBrowserGuide();
  register();
}

/** Use only the two known study entry points, never a caller-supplied redirect. */
function showBrowserGuide() {
  const key='word-garden:in-app:'+root.pathname;
  try { if (sessionStorage.getItem(key)==='continue') return; } catch {}
  const url=new URL(home?'./':'garden.html',root);
  const android=/Android/i.test(navigator.userAgent);
  const ios=/iPhone|iPad|iPod/i.test(navigator.userAgent);
  const dialog=document.createElement('dialog');
  dialog.id='external-guide';
  dialog.setAttribute('aria-labelledby','external-title');
  function add(tag,text) {
    const node=document.createElement(tag);
    node.textContent=text;
    dialog.append(node);
    return node;
  }
  add('h2',ios?'Safari에서 열어 주세요':'Chrome에서 열어 주세요').id='external-title';
  add('p','카카오톡 안에서는 영어 발음 듣기와 말하기 연습이 작동하지 않을 수 있어요.');
  if (android) {
    const link=add('a','Chrome으로 열기');
    link.href='intent://'+url.host+url.pathname+'#Intent;scheme='+url.protocol.slice(0,-1)+
      ';package=com.android.chrome;end';
  }
  add('p',ios?'상단 주소나 공유 메뉴에서 외부 브라우저로 열기를 선택하세요.':
    '열리지 않으면 카카오톡 메뉴에서 다른 브라우저로 열기를 선택하세요.');
  const copy=add('button','주소 복사');
  const status=add('p','');
  status.setAttribute('role','status');
  copy.onclick=async()=>{
    try {
      await navigator.clipboard.writeText(url.href);
      status.textContent='주소를 복사했습니다. '+(ios?'Safari':'Chrome')+' 주소창에 붙여넣으세요.';
    } catch {
      status.textContent='아래 주소를 길게 눌러 복사하세요.';
      const field=dialog.querySelector('input') || add('input','');
      field.value=url.href;
      field.readOnly=true;
      field.setAttribute('aria-label','학습 주소');
      field.focus();
      field.select();
    }
  };
  add('button','카카오톡에서 계속하기').onclick=()=>dialog.close();
  dialog.onclose=()=>{
    try {sessionStorage.setItem(key,'continue');} catch {}
    dialog.remove();
  };
  document.body.append(dialog);
  dialog.showModal();
}
