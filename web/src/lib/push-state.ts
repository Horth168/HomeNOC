export type PushState = 'ready' | 'install' | 'blocked' | 'unsupported'
/** What stands between this device and notifications. An iPhone offers them only to an app opened from the Home Screen. */
export function pushState(x: { supported: boolean; apple: boolean; installed: boolean; permission: NotificationPermission }): PushState {
  if (!x.supported) return x.apple && !x.installed ? 'install' : 'unsupported'
  return x.permission === 'denied' ? 'blocked' : 'ready'
}
