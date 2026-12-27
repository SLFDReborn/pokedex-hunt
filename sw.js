const SHELL='dex-hunt-shell-v68', RUNTIME='dex-hunt-runtime-v1', IMAGES='dex-hunt-images-v3', OLD_IMAGES='dex-hunt-images-v2';
const files=["./product-decks.js?v=0.21.2","./deck-data.js?v=0.21.2","./deck-meta.js?v=0.21.2","./lorcana-deck-state.js?v=0.21.2","./lorcana-decks.js?v=0.21.2","./lorcana-deck-builder.js?v=0.21.2","./card-groups.js?v=0.21.2","./lorcana-views.js?v=0.21.2","./lorcana-groups.js?v=0.21.2","./lorcana-deck-wishlist.js?v=0.21.2","./deck-list.js?v=0.21.2","./assets/types/pokemon-sprite.png","./assets/types/lorcana-amber.svg","./assets/types/lorcana-amethyst.svg","./assets/types/lorcana-emerald.svg","./assets/types/lorcana-ruby.svg","./assets/types/lorcana-sapphire.svg","./assets/types/lorcana-steel.svg","./card-filters.js?v=0.21.2","./catalog-variants.js?v=0.21.2","./catalog-images.js?v=0.21.2","./auto-more.js?v=0.21.2","./card-detail.js?v=0.21.2","./multiselect.js?v=0.21.2","./collection-sharing.js?v=0.21.2","./catalog-pack.js?v=0.21.2","./pokemon-collection.js?v=0.21.2","./pokemon-collection-core.js?v=0.21.2","./lorcana-catalogue.js?v=0.21.2","./lorcana-collections.js?v=0.21.2","./lorcana-lists.js?v=0.21.2","./lorcana-hunt.js?v=0.21.2","./lorcana-wishlists.js?v=0.21.2","./catalog-api.js?v=0.21.2","./catalog-pokemon.js?v=0.21.2","./catalog-pokemon-read.js?v=0.21.2","./catalog-admin.js?v=0.21.2","./catalog-lorcana.js?v=0.21.2","./lorcana.js?v=0.21.2","./lorcana-core.js?v=0.21.2","./lorcana-storage.js?v=0.21.2","./data/lorcana-en.json?v=0.21.2","./","./index.html","./style.css?v=0.21.2","./app.js?v=0.21.2","./list-sharing.js?v=0.21.2","./catalog-search.js?v=0.21.2","./catalogue-cache.js?v=0.21.2","./collection.js?v=0.21.2","./config.js?v=0.21.2","./database.js?v=0.21.2","./demo.js?v=0.21.2","./dextcg-core.js?v=0.21.2","./dextcg-import.js?v=0.21.2","./image-policy.js?v=0.21.2","./images.js?v=0.21.2","./model.js?v=0.21.2","./shared-catalogue.js?v=0.21.2","./social-finds.js?v=0.21.2","./supabase-sync.js?v=0.21.2","./test-auth.js?v=0.21.2","./test-accounts.js?v=0.21.2","./sync-core.js?v=0.21.2","./sync-engine.js?v=0.21.2","./sync-state.js?v=0.21.2","./sync-storage.js?v=0.21.2","./manifest.webmanifest","./icon.svg","./icon192.png","./icon512.png"];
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
