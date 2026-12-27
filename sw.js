// Lets the site be added to a phone's home screen as an app.
// Pages and data always come from the network, so updates show straight away;
// if the phone is offline, the last copy of the page is shown instead.
const CACHE = 'sow-shell-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || req.mode !== 'navigate') return; // everything else goes straight to the network
  e.respondWith(
    fetch(req).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put('/', copy)).catch(() => {});
      return res;
    }).catch(() => caches.match('/').then(r => r || Response.error()))
  );
});
