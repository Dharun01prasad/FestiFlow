// FestiFlow service worker. It makes the site installable and lets the page show system
// notifications on Android (where `new Notification()` is not allowed). It caches nothing:
// passes and queues must always be live, so every request goes straight to the network.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

// Tapping a notification brings the passes page back to the front.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = all.find((c) => new URL(c.url).pathname.startsWith('/passes')) ?? all[0];
    if (open) { await open.focus(); if ('navigate' in open && !open.url.includes('/passes')) await open.navigate('/passes'); return; }
    await self.clients.openWindow('/passes');
  })());
});
