// The profile columns a signed-out visitor may read. Mirrors the column grant on public.profiles for the
// `anon` role (audit step 3a). Anything not listed here (email, phone_number, dob, billing, consent, ...)
// is refused by the database for signed-out requests, and `select('*')` fails outright, so public pages
// must ask for these columns by name.
export const PUBLIC_PROFILE_COLUMNS = [
  'id', 'role', 'full_name', 'country', 'region', 'school', 'form_level', 'subjects_of_study',
  'tutor_type', 'teaching_mode', 'response_time_minutes', 'attendance_rate', 'rating_average',
  'rating_count', 'created_at', 'updated_at', 'institution_id', 'avatar_url', 'username',
  'display_name', 'bio', 'tutor_verification_status', 'tutor_verified_at', 'is_suspended',
  'allow_same_day_bookings', 'profile_banner_url', 'teaching_levels', 'pause_1on1', 'admin_boost',
  'pin_rank', 'accepts_feedback_requests', 'form_level_school_year',
].join(',');
