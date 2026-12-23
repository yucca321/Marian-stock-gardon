// Marian garden service worker 2026.12.23-0845 - network-first, never serve stale page when online
const C='marian-garden-2026.12.23-0845';
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(['./icon.svg','./manifest.webmanifest'])).catch(()=>{}).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==C).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('message',e=>{if(e.data==='SKIP_WAITING')self.skipWaiting()});
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(e.request.method!=='GET'||u.origin!==location.origin)return;
  const fresh=e.request.mode==='navigate'||/\.(html|js|json|webmanifest)$/.test(u.pathname)||u.pathname.endsWith('/');
  e.respondWith(
    fetch(e.request, fresh?{cache:'reload'}:undefined).then(r=>{
      if(r&&r.ok){const x=r.clone();caches.open(C).then(c=>c.put(e.request,x))}
      return r;
    }).catch(()=>caches.match(e.request,{ignoreSearch:true}).then(m=>m||caches.match('./index.html')))
  );
});
