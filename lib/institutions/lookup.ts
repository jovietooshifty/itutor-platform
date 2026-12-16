/**
 * The institution a typed school name stands for, or null.
 *
 * Account screens keep the school as free text (profiles.school) but the
 * marketplace's School filter, and the school communities, key on
 * profiles.institution_id. Picking a listed school fills in its exact name, so
 * an exact (case-insensitive) match here is that pick; anything else is a
 * school that is not listed and has no id. Browser only.
 */
export async function institutionIdForName(name: string | null | undefined): Promise<string | null> {
  const n = (name ?? '').trim();
  if (!n) return null;
  try {
    const res = await fetch(`/api/institutions/search?q=${encodeURIComponent(n)}`, { cache: 'no-store' });
    if (!res.ok) return null;
    const json = (await res.json()) as { institutions?: Array<{ id: string; name: string }> };
    const hit = (json.institutions ?? []).find((i) => i.name.trim().toLowerCase() === n.toLowerCase());
    return hit?.id ?? null;
  } catch {
    return null;
  }
}
