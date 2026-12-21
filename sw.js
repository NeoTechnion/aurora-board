'use strict';
// Installation is optional. No offline storage, fetch interception, or background sync.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
