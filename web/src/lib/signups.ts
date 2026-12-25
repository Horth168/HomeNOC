/** Whether the server accepts new accounts. Any doubt counts as no, so visitors are not offered something that would fail. */
export async function signupsOpen(url: string, key: string, get: typeof fetch = fetch): Promise<boolean> {
  try {
    const r = await get(`${url}/auth/v1/settings`, { headers: { apikey: key }, signal: AbortSignal.timeout(10_000) })
    return r.ok && ((await r.json()) as { disable_signup?: unknown } | null)?.disable_signup === false
  } catch { return false }
}
