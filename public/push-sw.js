/* Pardais Party Real-Time Web Push Service Worker Extension */
self.addEventListener('push', function (event) {
  let payload = {
    title: 'Pardais Party',
    body: 'You have a new notification.',
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: 'pardais-party-alert',
    actionType: 'notifications',
    actionTarget: '',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload = Object.assign(payload, parsed);
      }
    } catch (_err) {
      try {
        payload.body = event.data.text() || payload.body;
      } catch (_e2) {
        // fallback to default body
      }
    }
  }

  const options = {
    body: payload.body,
    icon: payload.icon || '/pwa-192x192.png',
    badge: payload.badge || '/pwa-192x192.png',
    tag: payload.tag || 'pardais-party-alert',
    renotify: true,
    vibrate: [120, 60, 120],
    data: {
      url: '/',
      actionType: payload.actionType || 'notifications',
      actionTarget: payload.actionTarget || '',
      actorUid: payload.actorUid || '',
      notificationId: payload.id || '',
    },
  };

  event.waitUntil(self.registration.showNotification(payload.title || 'Pardais Party', options));
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  const data = (event.notification && event.notification.data) || {};
  const targetUrl =
    data.actionType && data.actionType !== 'notifications'
      ? '/?open=' +
        encodeURIComponent(String(data.actionType)) +
        (data.actionTarget ? '&target=' + encodeURIComponent(String(data.actionTarget)) : '')
      : '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clientList) {
      for (let i = 0; i < clientList.length; i++) {
        const client = clientList[i];
        if ('focus' in client) {
          client.postMessage({
            type: 'PARDAIS_PUSH_CLICK',
            actionType: data.actionType || 'notifications',
            actionTarget: data.actionTarget || '',
            actorUid: data.actorUid || '',
            notificationId: data.notificationId || '',
          });
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    }),
  );
});
