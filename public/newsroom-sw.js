// Push only. No fetch handler, offline copy, token or story content.
self.addEventListener('push', (event) => {
  const payload = event.data?.json();
  const ticketId =
    Number.isSafeInteger(payload?.ticketId) && payload.ticketId > 0 ? payload.ticketId : null;
  const tag = Number.isSafeInteger(payload?.id) ? `newsroom-${payload.id}` : 'newsroom';
  event.waitUntil(
    self.registration.showNotification('An Lantawan Newsroom', {
      body:
        payload?.kind === 'test'
          ? 'Notifications are on for this device.'
          : 'Open your inbox to see the update.',
      icon: '/newsroom-192.png',
      tag,
      data: { ticketId, assignments: payload?.kind === 'assignment' && !ticketId },
    }),
  );
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const id = event.notification.data?.ticketId;
  const url = new URL(
    event.notification.data?.assignments ? '/admin' : '/admin?view=inbox',
    self.location.origin,
  );
  if (Number.isSafeInteger(id) && id > 0) url.searchParams.set('ticket', String(id));
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window' });
      const match = windows.find((client) => client.url === url.href);
      // Never navigate a different open editor away from unsaved work.
      if (match) await match.focus();
      else await self.clients.openWindow(url.href);
    })(),
  );
});
