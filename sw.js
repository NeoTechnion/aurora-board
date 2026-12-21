'use strict';
// Cache a fixed public build only. No API, fragment, invitation or user data.
const base = self.registration.scope;
const version = 'aurora-public-1.6.1-' + new URL(base).pathname;
const publicFiles = new Set(['./', 'index.html', 'phone.js?v=161', 'phone.css?v=161', 'style.css',
  'wire.js?v=161', 'unlock.js?v=161', 'manifest.webmanifest', 'icons.svg', 'mark.svg', 'aurora.svg',
  'apple.png', 'icon192.png', 'icon512.png'].map(name => new URL(name, base).href));
self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(version);
  await cache.addAll([...publicFiles].map(url => new Request(url, {
    credentials:'omit', redirect:'error', cache:'reload', referrerPolicy:'no-referrer'
  })));
  await self.skipWaiting();
})()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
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
