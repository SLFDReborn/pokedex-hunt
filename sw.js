const SHELL='dex-hunt-shell-v23', RUNTIME='dex-hunt-runtime-v1', IMAGES='dex-hunt-images-v3', OLD_IMAGES='dex-hunt-images-v2';
const files=['./','./index.html','./style.css?v=0.9.2','./app.js?v=0.9.2','./model.js?v=0.9.0','./database.js?v=0.9.0','./images.js?v=0.9.0','./supabase-sync.js?v=0.9.0','./sync-core.js?v=0.9.0','./catalog-search.js?v=0.9.0','./shared-catalogue.js?v=0.9.0','./social-finds.js?v=0.9.0','./dextcg-import.js?v=0.9.2','./config.js','./demo.js','./manifest.webmanifest','./icon.svg','./icon192.png','./icon512.png'];
self.addEventListener('install',e=>e.waitUntil(caches.open(SHELL).then(c=>c.addAll(files)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>(k.startsWith('dex-hunt-shell-')&&k!==SHELL)||k==='dex-hunt-images-v1').map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
  const r=e.request;if(r.method!=='GET')return;const u=new URL(r.url);
  if(u.origin===self.location.origin){
    e.respondWith((async()=>{
      try {const res=await fetch(r);if(res.ok)return res;}catch{}
      const c=await caches.open(SHELL);return (await c.match(r))||(r.mode==='navigate'?await c.match('./index.html'):null)||Response.error();
    })());return;
  }
  // Once a configured app has loaded the pinned Supabase browser client, keep
  // that module graph available so an offline reload can still queue edits.
  if(r.destination==='script'&&u.hostname==='cdn.jsdelivr.net'){
    e.respondWith((async()=>{const cache=await caches.open(RUNTIME);try{const response=await fetch(r);if(response.ok)cache.put(r,response.clone());return response}catch{return (await cache.match(r))||Response.error()}})());return;
  }
  // Never block image rendering on a cache write, and never blindly cache opaque errors.
  if(r.destination==='image')e.respondWith((async()=>{
    try {const c=await caches.open(IMAGES);const match=await c.match(r);if(match)return match;const old=await caches.open(OLD_IMAGES);const previous=await old.match(r);if(previous)return previous;}catch{}
    return fetch(r);
  })());
});
