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
    actorUid: '',
    actorName: '',
    actorPhoto: '',
    unreadCount: 1,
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

  const actionType = String(payload.actionType || 'notifications').toLowerCase();
  const primaryActionTitle =
    actionType === 'live'
      ? 'Join Live'
      : actionType === 'party'
        ? 'Join Party'
        : actionType === 'chat'
          ? 'Open Chat'
          : 'Open';

  const options = {
    body: payload.body,
    icon: payload.icon || '/pwa-192x192.png',
    badge: payload.badge || '/pwa-192x192.png',
    tag: payload.tag || 'pardais-party-alert',
    renotify: true,
    vibrate: [140, 60, 140],
    timestamp: Date.now(),
    actions: [{ action: 'open', title: primaryActionTitle }],
    data: {
      url: '/',
      actionType: payload.actionType || 'notifications',
      actionTarget: payload.actionTarget || '',
      actorUid: payload.actorUid || '',
      actorName: payload.actorName || '',
      actorPhoto: payload.actorPhoto || '',
      notificationId: payload.id || '',
    },
  };

  const badgePromise = (function () {
    try {
      if (self.navigator && typeof self.navigator.setAppBadge === 'function') {
        const count = Number(payload.unreadCount || 1);
        return self.navigator.setAppBadge(count > 0 ? count : 1).catch(function () {});
      }
    } catch (_e) {
      // ignore unsupported badge API
    }
    return Promise.resolve();
  })();

  event.waitUntil(
    Promise.all([
      self.registration.showNotification(payload.title || 'Pardais Party', options),
      badgePromise,
    ]),
  );
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  const data = (event.notification && event.notification.data) || {};
  const actionType = String(data.actionType || 'notifications');
  const actionTarget = String(data.actionTarget || '');
  const queryParts = [];
  if (actionType && actionType !== 'notifications') {
    queryParts.push('open=' + encodeURIComponent(actionType));
    if (actionTarget) queryParts.push('target=' + encodeURIComponent(actionTarget));
    if (data.actorName) queryParts.push('actorName=' + encodeURIComponent(String(data.actorName)));
    if (data.notificationId) queryParts.push('nid=' + encodeURIComponent(String(data.notificationId)));
  }
  const targetUrl = queryParts.length ? '/?' + queryParts.join('&') : '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clientList) {
      for (let i = 0; i < clientList.length; i++) {
        const client = clientList[i];
        if ('focus' in client) {
          client.postMessage({
            type: 'PARDAIS_PUSH_CLICK',
            actionType: actionType,
            actionTarget: actionTarget,
            actorUid: data.actorUid || '',
            actorName: data.actorName || '',
            actorPhoto: data.actorPhoto || '',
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
