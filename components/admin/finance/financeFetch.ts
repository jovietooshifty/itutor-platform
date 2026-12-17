'use client';

/**
 * fetch() for /api/admin/finance/*. If the 12-hour unlock has run out the
 * server answers 423; reloading lets the server-side gate show the unlock form.
 */
export async function financeFetch<T = any>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    cache: 'no-store',
  });
  if (res.status === 423) {
    window.location.reload();
    throw new Error('Finance is locked');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error || `Request failed (${res.status})`);
  return body as T;
}
