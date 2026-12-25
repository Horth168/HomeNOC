// Loaded by the app's service worker. Shows alerts sent by the notify function and opens the app when one is tapped.
self.addEventListener('push', (e) => {
  let n = {}
  try { n = e.data.json().notification || {} } catch { /* shown with the default text: a push must always show something */ }
  e.waitUntil(self.registration.showNotification(n.title || 'HomeNOC', { body: n.body || 'Open the app to see what changed.', tag: n.tag || 'homenoc', icon: '/icon-192.png', data: { url: n.navigate } }))
})
self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  let url = new URL('/alerts', self.location.origin)
  try { const u = new URL(e.notification.data.url); if (u.origin === self.location.origin) url = u } catch { /* keep the alerts page */ }
  e.waitUntil((async () => {
    const open = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))[0]
    if (!open) return self.clients.openWindow(url.href)
    await open.focus()
    // Navigating reloads the page, so the open app is asked to move there by itself.
    open.postMessage({ open: url.pathname })
  })())
})
