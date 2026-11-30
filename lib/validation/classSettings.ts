import { z } from 'zod';
import { MEETING_LINK_MODES } from '@/lib/types/groups';
import { CLASS_LINK_MAX_LENGTH } from '@/lib/utils/meetingLink';

const WHATSAPP_RE = /^https:\/\/chat\.whatsapp\.com\//;
const CLASSROOM_RE = /^https:\/\/classroom\.google\.com\/(c|h)\//;

export const classSettingsSchema = z.object({
  visibility: z.enum(['public', 'private']).optional(),
  require_join_requests: z.boolean().optional(),
  auto_suspend_missed_payment: z.boolean().optional(),
  // Opens paid preorders. The route re-checks that the class has a schedule
  // starting in the future before honouring `true`.
  secure_spot_enabled: z.boolean().optional(),
  grace_period_days: z.number().int().min(0).max(30).optional(),
  whatsapp_url: z.string().regex(WHATSAPP_RE, 'Must be a valid WhatsApp group link (https://chat.whatsapp.com/…)').or(z.literal('')).or(z.null()).optional(),
  google_classroom_link: z.string().regex(CLASSROOM_RE, 'Must be a valid Google Classroom link (https://classroom.google.com/c/… or /h/…)').or(z.literal('')).or(z.null()).optional(),
  primary_channel: z.enum(['native', 'whatsapp', 'classroom']).optional(),
  parent_feedback_mode: z.enum(['off', 'included_free', 'paid_addon']).optional(),
  parent_feedback_price: z.number().min(0).or(z.null()).optional(),
  // How students join: 'generated' (Meet / Zoom, minted on the tutor's first
  // Join) or 'custom' (the tutor's own link, in meeting_link).
  meeting_link_mode: z.enum(MEETING_LINK_MODES).optional(),
  // Deliberately loose here. The route runs it through normalizeClassLinkUrl,
  // which accepts "zoom.us/j/123" and a pasted invitation — z.string().url()
  // refused both, and accepted javascript: — and it is honoured ONLY alongside
  // meeting_link_mode in the same body. The cap mirrors the DB CHECK.
  meeting_link: z.string().max(CLASS_LINK_MAX_LENGTH, 'That link is too long.').or(z.literal('')).or(z.null()).optional(),
  price_monthly: z.number().min(0).or(z.null()).optional(),
  // 'ONE_TIME' = crash course (migration 285): one fee, in price_per_course.
  pricing_model: z.enum(['MONTHLY', 'FREE', 'PER_SESSION', 'ONE_TIME']).optional(),
  price_per_course: z.number().min(0).max(100_000).or(z.null()).optional(),
  member_service_fee: z.number().min(0).optional(),
});

export type ClassSettingsInput = z.infer<typeof classSettingsSchema>;
