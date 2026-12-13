/* global flowpayTestAlerts */
'use strict';
importScripts('./alerts.js');
self.addEventListener('push', event => {
  const kind = event.data?.text();
  if (!Object.hasOwn(flowpayTestAlerts, kind)) return;
  const [title, body] = flowpayTestAlerts[kind];
  event.waitUntil(self.registration.showNotification(title, {
    body, tag: 'flowpay-fictional-' + kind, renotify: true, data: {kind}
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const destination = new URL('./', self.registration.scope);
  destination.searchParams.set('opened', event.notification.data.kind);
  event.waitUntil(clients.openWindow(destination.href));
});
