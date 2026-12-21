// Server helpers for the tutor's Coupons & promotions section.

import type { SupabaseClient } from '@supabase/supabase-js';
import { basePriceOf, isOneTime } from '@/lib/promotions/pricing';

export interface TutorClass {
  id: string;
  name: string;
  subject: string | null;
  pricing_model: string | null;
  base_price: number;
  one_time: boolean;
}

/** The tutor's live classes that can be discounted (they have a price). */
export async function loadTutorClasses(admin: SupabaseClient, tutorId: string): Promise<TutorClass[]> {
  let rows: any[] = [];
  for (const cols of [
    'id, name, subject, pricing_model, price_monthly, price_per_course, archived_at',
    'id, name, subject, pricing_model, price_monthly, archived_at',
  ]) {
    const { data, error } = await admin
      .from('groups')
      .select(cols)
      .eq('tutor_id', tutorId)
      .is('archived_at', null)
      .order('created_at', { ascending: false })
      .limit(200);
    if (!error) {
      rows = data ?? [];
      break;
    }
  }
  return rows
    .map((g) => ({
      id: g.id as string,
      name: (g.name as string) || 'Untitled class',
      subject: (g.subject as string | null) ?? null,
      pricing_model: (g.pricing_model as string | null) ?? null,
      base_price: basePriceOf(g),
      one_time: isOneTime(g),
    }))
    // MONTHLY with a price, or a one-time course with a price. A free class
    // has nothing to discount.
    .filter((g) => g.base_price > 0 && (g.pricing_model === 'MONTHLY' || g.one_time));
}

/** Statuses that mean the student already pays (or holds a paid place) for the class. */
export const PAYING_STATUSES = ['ACTIVE', 'GRACE', 'SUSPENDED', 'SECURED', 'SECURED_PENDING_PAYMENT'];

/**
 * Students the tutor knows: anyone on (or asking to join) one of the tutor's
 * classes. A scholarship can be given to any of them, for any of the tutor's
 * classes, including one they have not joined yet.
 */
export async function loadTutorStudents(
  admin: SupabaseClient,
  tutorId: string,
  classes: Array<{ id: string; name: string }>
): Promise<Array<{ id: string; name: string; classes: Array<{ id: string; name: string }>; paying: string[] }>> {
  const ids = classes.map((c) => c.id);
  if (ids.length === 0) return [];
  const { data: members } = await admin
    .from('group_members')
    .select('user_id, group_id, status')
    .in('group_id', ids)
    .in('status', ['approved', 'pending'])
    .limit(2000);
  const byStudent = new Map<string, Set<string>>();
  for (const m of (members ?? []) as Array<{ user_id: string; group_id: string }>) {
    if (m.user_id === tutorId) continue;
    if (!byStudent.has(m.user_id)) byStudent.set(m.user_id, new Set());
    byStudent.get(m.user_id)!.add(m.group_id);
  }
  const studentIds = Array.from(byStudent.keys());
  if (studentIds.length === 0) return [];

  const [{ data: people }, { data: enrolments }] = await Promise.all([
    admin.from('profiles').select('id, full_name, display_name, role').in('id', studentIds),
    admin
      .from('group_enrollments')
      .select('student_id, group_id, status')
      .in('group_id', ids)
      .in('student_id', studentIds)
      .eq('enrollment_type', 'SUBSCRIPTION')
      .in('status', PAYING_STATUSES),
  ]);
  const paying = new Map<string, string[]>();
  for (const e of (enrolments ?? []) as Array<{ student_id: string; group_id: string }>) {
    paying.set(e.student_id, [...(paying.get(e.student_id) ?? []), e.group_id]);
  }
  const nameOfClass = new Map(classes.map((c) => [c.id, c.name]));
  return ((people ?? []) as Array<{ id: string; full_name: string | null; display_name: string | null; role: string | null }>)
    .filter((p) => p.role === 'student')
    .map((p) => ({
      id: p.id,
      name: p.display_name || p.full_name || 'Student',
      classes: Array.from(byStudent.get(p.id) ?? []).map((id) => ({ id, name: nameOfClass.get(id) ?? 'Class' })),
      paying: paying.get(p.id) ?? [],
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
