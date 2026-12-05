export type UserRole = 'student' | 'parent' | 'tutor' | 'admin' | 'marketing';

export interface Profile {
  id: string;
  role: UserRole;
  full_name: string;
  username?: string;
  display_name?: string;
  email: string;
  phone_number?: string;
  dob?: string;
  gender?: string;
  country?: string;
  country_code?: string;
  region?: string;
  school?: string;
  institution_id?: string;
  form_level?: string;
  subjects_of_study?: string[];
  notification_preferences?: { lessons: boolean; reminders: boolean; marketing: boolean; sms: boolean } | null;
  tutor_subjects?: string[];
  teaching_levels?: string[];
  billing_mode?: 'parent_required' | 'self_allowed';
  tutor_type?: 'professional_teacher' | 'university_tutor' | 'graduate_tutor';
  teaching_mode?: 'online' | 'in_person' | 'both';
  response_time_minutes?: number;
  attendance_rate?: number;
  rating_average?: number;
  rating_count: number;
  bio?: string | null;
  avatar_url?: string | null;
  profile_banner_url?: string | null;
  created_at: string;
  updated_at: string;
  is_reviewer?: boolean;
  tutor_verification_status?: string;
  tutor_verified_at?: string;
  is_suspended?: boolean;
  suspension_reason?: string;
  suspended_at?: string;
  suspended_by?: string;
  suspension_lifted_at?: string;
  suspension_lifted_by?: string;
  allow_same_day_bookings?: boolean;
  is_dev_account?: boolean;
}

export interface ParentChildLink {
  id: string;
  parent_id: string;
  child_id: string;
  child_color?: string;
  created_at: string;
}

export interface Subject {
  id: string;
  name: string;
  curriculum: 'CSEC' | 'CAPE';
  level: string;
  code?: string;
  created_at: string;
}

export interface TutorSubject {
  id: string;
  tutor_id: string;
  subject_id: string;
  price_per_hour_ttd: number;
  mode: 'online' | 'in_person' | 'either';
  created_at: string;
}

// Note: For detailed Session types, import from '@/lib/types/sessions'
// This is a simplified version for basic database operations
export interface Session {
  id: string;
  booking_id: string;
  student_id: string;
  tutor_id: string;
  subject_id: string;
  payer_id?: string;
  provider: 'google_meet' | 'zoom';
  status: 'SCHEDULED' | 'JOIN_OPEN' | 'COMPLETED_ASSUMED' | 'NO_SHOW_STUDENT' | 'EARLY_END_SHORT' | 'CANCELLED';
  payment_status: 'unpaid' | 'pending' | 'paid' | 'failed' | 'refunded';
  scheduled_start_at: string;
  scheduled_end_at: string;
  duration_minutes: number;
  price_per_hour_ttd?: number;
  amount_ttd?: number;
  charge_amount_ttd: number;
  created_at: string;
  updated_at: string;
}

export interface Rating {
  id: string;
  session_id: string;
  student_id: string;
  tutor_id: string;
  stars: number;
  comment?: string;
  created_at: string;
}

/** Student self-reported plan to attend (not tutor-managed). */
export interface SessionStudentAttendance {
  session_id: string;
  student_id: string;
  status: 'attending' | 'not_attending';
  updated_at: string;
}

export interface TutorVerification {
  id: string;
  tutor_id: string;
  status: 'pending' | 'approved' | 'rejected';
  uploaded_doc_url: string;
  created_at: string;
  verified_at?: string;
  verified_by?: string;
  notes?: string;
}
