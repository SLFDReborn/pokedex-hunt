const SHELL='dex-hunt-shell-v53', RUNTIME='dex-hunt-runtime-v1', IMAGES='dex-hunt-images-v3', OLD_IMAGES='dex-hunt-images-v2';
const files=["./catalog-images.js?v=0.14.4","./auto-more.js?v=0.14.4","./card-detail.js?v=0.14.4","./multiselect.js?v=0.14.4","./collection-sharing.js?v=0.14.4","./catalog-pack.js?v=0.14.4","./pokemon-collection.js?v=0.14.4","./pokemon-collection-core.js?v=0.14.4","./lorcana-catalogue.js?v=0.14.4","./lorcana-collections.js?v=0.14.4","./lorcana-lists.js?v=0.14.4","./lorcana-hunt.js?v=0.14.4","./lorcana-wishlists.js?v=0.14.4","./catalog-api.js?v=0.14.4","./catalog-pokemon.js?v=0.14.4","./catalog-pokemon-read.js?v=0.14.4","./catalog-admin.js?v=0.14.4","./catalog-lorcana.js?v=0.14.4","./lorcana.js?v=0.14.4","./lorcana-core.js?v=0.14.4","./lorcana-storage.js?v=0.14.4","./data/lorcana-en.json?v=0.14.4","./","./index.html","./style.css?v=0.14.4","./app.js?v=0.14.4","./list-sharing.js?v=0.14.4","./catalog-search.js?v=0.14.4","./catalogue-cache.js?v=0.14.4","./collection.js?v=0.14.4","./config.js?v=0.14.4","./database.js?v=0.14.4","./demo.js?v=0.14.4","./dextcg-core.js?v=0.14.4","./dextcg-import.js?v=0.14.4","./image-policy.js?v=0.14.4","./images.js?v=0.14.4","./model.js?v=0.14.4","./shared-catalogue.js?v=0.14.4","./social-finds.js?v=0.14.4","./supabase-sync.js?v=0.14.4","./test-auth.js?v=0.14.4","./test-accounts.js?v=0.14.4","./sync-core.js?v=0.14.4","./sync-engine.js?v=0.14.4","./sync-state.js?v=0.14.4","./sync-storage.js?v=0.14.4","./manifest.webmanifest","./icon.svg","./icon192.png","./icon512.png"];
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
