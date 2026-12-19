/* Sentinel Chart Terminal Push & Notification Service Worker */

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let payload = {
    id: `sentinel_${Date.now()}`,
    title: 'SENTINEL Alert',
    body: 'Price or SMC alert condition triggered.',
    symbol: '',
    url: '/',
    tag: '',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload = {
          id: typeof parsed.id === 'string' && parsed.id ? parsed.id : payload.id,
          title: typeof parsed.title === 'string' && parsed.title ? parsed.title : payload.title,
          body: typeof parsed.body === 'string' && parsed.body ? parsed.body : payload.body,
          symbol: typeof parsed.symbol === 'string' ? parsed.symbol : '',
          url: typeof parsed.url === 'string' && parsed.url.startsWith('/') ? parsed.url : '/',
          tag: typeof parsed.tag === 'string' && parsed.tag ? parsed.tag : '',
        };
      }
    } catch {
      try {
        const text = event.data.text();
        if (text) payload.body = text;
      } catch {
        // Keep default payload
      }
    }
  }

  const tag = payload.tag || payload.id || `sentinel_${Date.now()}`;
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/icons/notification-icon.png',
      badge: '/icons/badge-72x72.png',
      tag,
      renotify: true,
      vibrate: [180, 90, 240],
      data: {
        id: payload.id,
        symbol: payload.symbol,
        url: payload.url,
      },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const targetUrl =
    typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
