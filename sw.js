'use strict';
// Cache a fixed public build only. No API, fragment, invitation or user data.
const base = self.registration.scope;
const version = 'aurora-public-1.7.0-' + new URL(base).pathname;
const publicFiles = new Set(['./', 'index.html', 'phone.js?v=17', 'phone.css?v=17', 'style.css',
  'wire.js?v=17', 'unlock.js?v=17', 'manifest.webmanifest', 'icons.svg', 'mark.svg', 'aurora.svg',
  'apple.png', 'icon192.png', 'icon512.png'].map(name => new URL(name, base).href));
self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(version);
  await cache.addAll([...publicFiles].map(url => new Request(url, {
    credentials:'omit', redirect:'error', cache:'reload', referrerPolicy:'no-referrer'
  })));
  await self.skipWaiting();
})()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  // Only public UI bundles from this exact application scope. Neither the
  // encrypted local unlock record nor other sites' storage is touched.
  const path = new URL(base).pathname;
  const previous = new Set(['1.2.1','1.3.0','1.4.0','1.5.0','1.6.0','1.6.1']
    .map(v=>'aurora-public-'+v+'-'+path));
  for(const name of await caches.keys())if(previous.has(name)&&name!==version)await caches.delete(name);
  await self.clients.claim();
})()));
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  url.hash = '';
  if (!publicFiles.has(url.href)) return;
  event.respondWith((async () => {
    const shell = await (await caches.open(version)).match(url.href);
    return shell || fetch(req);
  })());
});
