'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import { Check, GraduationCap, Lightbulb, Loader2, UserRound, Users, X as XIcon } from 'lucide-react';
import { supabase } from '@/lib/supabase/client';
import InstitutionAutocomplete from '@/components/InstitutionAutocomplete';
import { Institution } from '@/lib/hooks/useInstitutionsSearch';
import { setUserSubjects } from '@/lib/supabase/userSubjects';
import { saveLearnerSubjects } from '@/lib/auth/saveLearnerSubjects';
import { ensureSchoolCommunityAndMembership } from '@/lib/actions/community';
import ProfilePhotoStep from '@/components/onboarding/ProfilePhotoStep';
import { cn } from '@/lib/utils';
import { isNewUiEnabled } from '@/lib/featureFlags/newUi';
import CompleteRoleV2 from '@/components/auth/v2/CompleteRoleV2';
import { parsePhone } from '@/lib/welcome/answers';
import AppleNameGate from '@/components/auth/AppleNameGate';
import { takeSignupRole } from '@/lib/auth/signupRoleHint';
import { newLearnerHome } from '@/lib/finder/links';
import { isNativeApp } from '@/lib/native/platform';
import { intakeToProfile, readTeachIntake } from '@/lib/native/teachIntake';
import { levelsForTutorSubject } from '@/components/auth/useSignupFlow';

type UserRole = 'student' | 'tutor' | 'parent';

const YEAR_LEVELS = [
  { value: 'SEA', label: 'SEA' },
  { value: 'Form 1', label: 'Form 1' },
  { value: 'Form 2', label: 'Form 2' },
  { value: 'Form 3', label: 'Form 3' },
  { value: 'Form 4', label: 'Form 4' },
  { value: 'Form 5', label: 'Form 5' },
  { value: 'Lower 6', label: 'Lower 6' },
  { value: 'Upper 6', label: 'Upper 6' },
];

const TUTOR_LEVELS = [
  { value: 'sea', label: 'SEA' },
  { value: 'form-1', label: 'Form 1' },
  { value: 'form-2', label: 'Form 2' },
  { value: 'form-3', label: 'Form 3' },
  { value: 'form-4', label: 'Form 4' },
  { value: 'form-5', label: 'Form 5' },
  { value: 'cape-1', label: 'CAPE Unit 1' },
  { value: 'cape-2', label: 'CAPE Unit 2' },
];

const TUTOR_SUBJECT_LIST = [
  'CSEC Mathematics', 'CSEC Additional Mathematics', 'CSEC English A', 'CSEC English B',
  'CSEC Physics', 'CSEC Chemistry', 'CSEC Biology', 'CSEC Human & Social Biology',
  'CSEC Information Technology', 'CSEC Principles of Accounts', 'CSEC Principles of Business',
  'CSEC Economics', 'CSEC Geography', 'CSEC History', 'CSEC Spanish', 'CSEC French',
  'CSEC Social Studies', 'CSEC Religious Education', 'CSEC Entrepreneurship', 'CSEC Tourism',
  'CAPE Pure Mathematics', 'CAPE Applied Mathematics', 'CAPE Physics', 'CAPE Chemistry',
  'CAPE Biology', 'CAPE Computer Science', 'CAPE Economics', 'CAPE Accounting',
  'CAPE Management of Business', 'CAPE Sociology', 'CAPE Literatures in English',
  'CAPE Communication Studies', 'CAPE Caribbean Studies', 'CAPE Law', 'CAPE History',
  'CAPE Geography', 'CAPE Information Technology',
  'SEA Mathematics', 'SEA English', 'SEA Creative Writing', 'SEA Science',
];

function CompleteRole() {
  const router = useRouter();

  const [userId, setUserId] = useState<string | null>(null);
  const [step, setStep] = useState<'role' | 'profile' | 'photo'>('role');
  const [role, setRole] = useState<UserRole | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  // Optional link code from a school lead or creator (Marketing spec Q4).
  const [referralCode, setReferralCode] = useState('');
  const [checkingSession, setCheckingSession] = useState(true);
  // PARENT_ACCOUNTS_ENABLED, served by /api/feature-flags. This page used to
  // hard-code the parent card as "Coming soon", so turning the flag on opened
  // parent signup for email accounts only — every Google signup lands here.
  const [parentAccountsEnabled, setParentAccountsEnabled] = useState(false);
  // Made with Google or Apple. Such an account starts as a student and skips
  // the role picker, so the age question has to be asked on the next screen.
  const [socialSignup, setSocialSignup] = useState(false);

  // Where to send them once this is finished. The auth callback forwards the
  // page the visitor originally wanted (a class from a QR code, a tutor
  // profile) as ?redirect=, since the role/profile step has to happen first.
  // Relative paths only — see the same guard in the auth callback.
  const searchParams = useSearchParams();
  const redirectParam = searchParams.get('redirect');
  const returnTo =
    redirectParam && redirectParam.startsWith('/') && !redirectParam.startsWith('//')
      ? redirectParam
      : null;

  // Profile picture — last step, after the required details, and always skippable.
  const [destination, setDestination] = useState(returnTo ?? '/student/dashboard');

  // Student profile
  const [affiliation, setAffiliation] = useState<'attend' | 'teach' | 'no' | null>(null);
  const [studentInstitution, setStudentInstitution] = useState<Institution | null>(null);
  const [tutorInstitution, setTutorInstitution] = useState<Institution | null>(null);
  const [year, setYear] = useState('');
  // Subjects picked in the Finder before this account existed; saved with the
  // student profile so the Google path keeps them too.
  const [finderSubjects, setFinderSubjects] = useState<string[]>([]);
  // Answered the Finder in this browser: with nowhere else asked for, a new
  // learner lands on those matches, and one who has not lands on the questions,
  // as email sign-up does.
  const [hasFinderRun, setHasFinderRun] = useState(false);
  const [finderEnabled, setFinderEnabled] = useState(false);

  /**
   * Pick up the year level from a Finder run answered before this account
   * existed — the Google path lands here rather than on SignupCard, so without
   * this the question is asked twice for OAuth signups only.
   *
   * Fills an empty field only, and only with a value that is actually an option.
   * Null for CAPE by construction (both sixth-form years normalise to it, so
   * there is no inverse), in which case they pick.
   */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/finder/prefill', { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as { enabled?: boolean; has_run?: boolean; form_level_label?: string | null; subjects?: string[] };
        if (!cancelled && data?.enabled) setFinderEnabled(true);
        if (!cancelled && data?.has_run) setHasFinderRun(true);
        if (!cancelled && Array.isArray(data?.subjects)) setFinderSubjects(data.subjects);
        const label = data?.form_level_label ?? null;
        if (cancelled || !label) return;
        if (!YEAR_LEVELS.some((y) => y.value === label)) return;
        setYear((current) => current || label);
      } catch {
        /* no run to read; the form behaves as it always did */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Tutor profile
  const [tLevels, setTLevels] = useState<string[]>([]);
  const [tSubjects, setTSubjects] = useState<string[]>([]);
  const [tQuery, setTQuery] = useState('');
  const [tPhone, setTPhone] = useState('');

  // A teacher who answered the app's questions before tapping Google or Apple
  // starts with those answers ticked, as email sign-up does (useSignupFlow).
  const teachIntakeApplied = useRef(false);
  useEffect(() => {
    if (step !== 'profile' || role !== 'tutor' || teachIntakeApplied.current) return;
    teachIntakeApplied.current = true;
    const { subjects, levels } = intakeToProfile(readTeachIntake());
    if (subjects.length > 0) setTSubjects(subjects);
    const all = Array.from(new Set([...levels, ...subjects.flatMap(levelsForTutorSubject)]));
    if (all.length > 0) setTLevels(all);
  }, [step, role]);

  useEffect(() => {
    const init = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.replace('/login'); return; }
      setUserId(user.id);
      setSocialSignup(['google', 'apple'].includes(user.app_metadata?.provider ?? ''));

      // Read while the spinner is still up, so the parent card renders once in
      // its final state rather than appearing as "Coming soon" and then changing.
      const parentFlag = fetch('/api/feature-flags', { cache: 'no-store' })
        .then((r) => r.json())
        .then((d) => Boolean(d?.parentAccountsEnabled))
        .catch(() => false);

      // Ask the server to resolve role for this user (checks linked accounts by email)
      try {
        const res = await fetch('/api/auth/resolve-role', { method: 'POST' });
        const data = await res.json();
        // Only redirect if it's a real destination — never redirect back to this page.
        // Prefer the visitor's original destination: a user complete enough for
        // resolve-role to answer must land back where they were headed (a campaign
        // page, a class from a QR code), not on a dashboard.
        if (data.redirect && !data.redirect.includes('complete-role')) {
          router.replace(returnTo ?? data.redirect);
          return;
        }
        // Role already set but profile incomplete — skip role picker, go straight to profile form
        if (data.role && !data.redirect) {
          setRole(data.role as UserRole);
          if (data.role !== 'parent') {
            setStep('profile');
          } else {
            // Parents need no extra profile step — back to where they were
            // headed, or their dashboard when nothing was carried across.
            router.replace(returnTo ?? '/parent/dashboard');
            return;
          }
        }
      } catch { /* continue to show role picker */ }

      const parents = await parentFlag;
      setParentAccountsEnabled(parents);
      // Chosen before the trip to Google or Apple: tick it, but let them confirm.
      const chosen = takeSignupRole();
      if (chosen && (chosen !== 'parent' || parents)) setRole((current) => current ?? chosen);
      setCheckingSession(false);
    };
    init();
  }, [router]);

  const toggleLevel = (v: string) =>
    setTLevels((cur) => cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v]);
  const addTutorSubject = (s: string) => { if (!tSubjects.includes(s)) setTSubjects((c) => [...c, s]); setTQuery(''); };
  const removeTutorSubject = (s: string) => setTSubjects((c) => c.filter((x) => x !== s));
  const filteredTutorSubjects = useMemo(() =>
    TUTOR_SUBJECT_LIST.filter((s) => s.toLowerCase().includes(tQuery.toLowerCase()) && !tSubjects.includes(s)).slice(0, 8),
    [tQuery, tSubjects]);

  const saveProfile = async (body: Record<string, unknown>) => {
    const res = await fetch('/api/auth/complete-profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to save profile');
    return data;
  };

  const handleRoleContinue = async () => {
    if (!role) { setError('Select a role to continue.'); return; }
    setError('');
    setLoading(true);
    try {
      await saveProfile({ role: 'set-role', newRole: role, referral_code: referralCode.trim() || undefined });
      if (role === 'parent') {
        const home = newLearnerHome({ returnTo, hasFinderRun, finderEnabled, dashboard: '/parent/dashboard' });
        // In the app a new parent is offered to add their child first, as after email sign-up.
        router.push(isNativeApp() ? `/app/parent/add-child?next=${encodeURIComponent(home)}` : home);
        return;
      }
      setStep('profile');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save role. Please try again.');
    } finally { setLoading(false); }
  };

  const handleStudentProfile = async () => {
    if (!affiliation) { setError('Select your school affiliation.'); return; }
    if (!year) { setError('Select your year level.'); return; }
    setError('');
    setLoading(true);
    try {
      const showSchool = affiliation === 'attend' || affiliation === 'teach';
      await saveProfile({
        role: 'student',
        form_level: year,
        school: showSchool && studentInstitution ? studentInstitution.name : null,
        institution_id: showSchool && studentInstitution ? studentInstitution.id : null,
      });
      if (showSchool && studentInstitution) await ensureSchoolCommunityAndMembership(userId!);
      if (finderSubjects.length > 0) await saveLearnerSubjects(userId!, finderSubjects, year);
      // The role dashboard is the FALLBACK, not the destination. `returnTo` is
      // the page the visitor was trying to reach before role selection cut in;
      // overwriting it here dropped it at the last step, after the callback had
      // carried it all this way.
      setDestination(newLearnerHome({ returnTo, hasFinderRun, finderEnabled, dashboard: '/student/dashboard' }));
      setStep('photo');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'An error occurred.');
    } finally { setLoading(false); }
  };

  const handleTutorProfile = async () => {
    if (tLevels.length === 0) { setError('Select at least one teaching level.'); return; }
    const needsSubjects = tLevels.some((l) => l !== 'sea');
    if (needsSubjects && tSubjects.length === 0) { setError('Select at least one subject.'); return; }
    // The new-UI form asks for a phone number (as email sign-up does for teachers).
    if (isNewUiEnabled()) {
      const parsed = parsePhone({ phone: tPhone });
      if (!parsed.ok) { setError(parsed.error); return; }
    }
    setError('');
    setLoading(true);
    try {
      await saveProfile({
        role: 'tutor',
        ...(isNewUiEnabled() ? { phone: tPhone } : {}),
        teaching_levels: tLevels,
        school: tutorInstitution ? tutorInstitution.name : undefined,
        institution_id: tutorInstitution ? tutorInstitution.id : undefined,
      });
      if (tSubjects.length > 0) await setUserSubjects(userId!, tSubjects);
      // Same as the student branch: honour `returnTo`. This is the path a
      // teacher takes when they choose Google from the Class Match Week card,
      // and landing them on the generic dashboard loses the campaign they came
      // for — the Google button cannot preset role=tutor, so role selection is
      // unavoidable here and dropping the destination is the only real break.
      // In the app a new teacher goes on to get verified, as after email sign-up.
      setDestination(returnTo ?? (isNativeApp() ? '/app/teach/verify' : '/tutor/dashboard'));
      setStep('photo');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'An error occurred.');
    } finally { setLoading(false); }
  };

  // New UI: same state and handlers, drawn by components/auth/v2/CompleteRoleV2.
  if (isNewUiEnabled()) {
    return (
      <CompleteRoleV2
        checking={checkingSession}
        step={step}
        userId={userId}
        role={role}
        setRole={setRole}
        error={error}
        clearError={() => setError('')}
        loading={loading}
        parentAccountsEnabled={parentAccountsEnabled}
        socialSignup={socialSignup}
        onRoleContinue={handleRoleContinue}
        years={YEAR_LEVELS}
        year={year}
        setYear={setYear}
        school={studentInstitution}
        setSchool={setStudentInstitution}
        tutorSchool={tutorInstitution}
        setTutorSchool={setTutorInstitution}
        markSchoolOptional={() => setAffiliation('attend')}
        onStudentSave={handleStudentProfile}
        tutorLevels={TUTOR_LEVELS}
        tLevels={tLevels}
        toggleLevel={toggleLevel}
        tSubjects={tSubjects}
        tQuery={tQuery}
        setTQuery={setTQuery}
        subjectMatches={filteredTutorSubjects}
        addSubject={addTutorSubject}
        removeSubject={removeTutorSubject}
        onTutorSave={handleTutorProfile}
        tutorPhone={tPhone}
        setTutorPhone={setTPhone}
        onDone={() => router.push(destination)}
      />
    );
  }

  if (checkingSession) {
    return (
      <div className="flex min-h-screen items-center justify-center" style={{ background: 'linear-gradient(135deg, #071a0e 0%, #0d2318 50%, #0a1e14 100%)' }}>
      </div>
    );
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-4" style={{ background: 'linear-gradient(135deg, #071a0e 0%, #0d2318 50%, #0a1e14 100%)' }}>
      <div className="w-full max-w-md rounded-3xl bg-white shadow-2xl">

        {/* Dark header with logo */}
        {/* rounded-t-3xl here rather than overflow-hidden on the card: this
            gradient is the only square-cornered thing in the card, and clipping
            it at the card level also clipped the institution dropdown below. */}
        <div className="flex items-center justify-center rounded-t-3xl px-8 py-6" style={{ background: 'linear-gradient(135deg, #071a0e 0%, #0d2318 100%)' }}>
          <img src="/assets/logo/itutor-logo-new.png" alt="iTutor" className="h-12 w-auto object-contain" />
        </div>

        <div className="p-8">
          {error && (
            <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3">
              <p className="text-sm text-red-600">{error}</p>
            </div>
          )}

          <AnimatePresence mode="wait">

            {/* ROLE SELECTION */}
            {step === 'role' && (
              <motion.div key="role" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.18 }}>
                <h2 className="font-display text-2xl font-bold tracking-tight">What brings you here?</h2>
                <p className="mt-1.5 text-sm text-gray-500">Pick what fits — you can adjust this later.</p>
                <div className="mt-6 space-y-3">
                  {([
                    { id: 'student' as UserRole, icon: <GraduationCap className="h-5 w-5" />, title: "I'm a student", desc: 'Find tutors and join lessons' },
                    { id: 'tutor' as UserRole, icon: <UserRound className="h-5 w-5" />, title: "I'm an iTutor", desc: 'Teach 1:1s and run lessons' },
                    ...(parentAccountsEnabled
                      ? [{ id: 'parent' as UserRole, icon: <Users className="h-5 w-5" />, title: "I'm a parent / guardian", desc: "Manage my child's learning" }]
                      : []),
                  ]).map(({ id, icon, title, desc }) => (
                    <button key={id} type="button" onClick={() => { setRole(id); setError(''); }}
                      className={cn('flex w-full items-center gap-4 rounded-2xl border-2 p-4 text-left transition',
                        role === id ? 'border-itutor-green bg-green-50' : 'border-gray-200 bg-white hover:border-itutor-green/40')}>
                      <div className={cn('grid h-11 w-11 shrink-0 place-items-center rounded-xl',
                        role === id ? 'bg-itutor-green text-white' : 'bg-gray-100 text-gray-400')}>
                        {icon}
                      </div>
                      <div className="flex-1">
                        <div className="font-semibold text-gray-900">{title}</div>
                        <div className="text-sm text-gray-500">{desc}</div>
                      </div>
                      <div className={cn('grid h-5 w-5 place-items-center rounded-full border-2 transition',
                        role === id ? 'border-itutor-green bg-itutor-green text-white' : 'border-gray-300')}>
                        {role === id && <Check className="h-3 w-3" strokeWidth={3} />}
                      </div>
                    </button>
                  ))}
                  {/* Parent — Coming Soon, while PARENT_ACCOUNTS_ENABLED is off */}
                  {!parentAccountsEnabled && (
                  <div className="flex w-full items-center gap-4 rounded-2xl border-2 border-dashed border-gray-200 bg-gray-50 p-4 opacity-60 cursor-not-allowed select-none">
                    <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-gray-100 text-gray-400">
                      <Users className="h-5 w-5" />
                    </div>
                    <div className="flex-1">
                      <div className="font-semibold text-gray-500 flex items-center gap-2">
                        I&apos;m a parent / guardian
                        <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-100 text-amber-700">Coming soon</span>
                      </div>
                      <div className="text-sm text-gray-400">Manage my child&apos;s learning</div>
                    </div>
                  </div>
                  )}
                </div>
                <label className="mt-5 block text-sm font-medium text-gray-700">
                  Invite or referral code <span className="font-normal text-gray-400">(optional)</span>
                  <input type="text" value={referralCode} onChange={(e) => setReferralCode(e.target.value)}
                    placeholder="If someone gave you one" autoComplete="off" autoCapitalize="none" maxLength={80}
                    className="mt-1.5 w-full rounded-lg border border-gray-200 px-3 py-2.5 text-sm font-normal outline-none transition focus:border-itutor-green focus:ring-2 focus:ring-green-100" />
                </label>
                <button onClick={handleRoleContinue} disabled={!role || loading}
                  className="mt-6 w-full rounded-xl bg-itutor-green py-3 text-sm font-bold text-white transition hover:bg-emerald-700 disabled:opacity-40">
                  {loading ? <Loader2 className="mx-auto h-4 w-4 animate-spin" /> : 'Continue'}
                </button>
              </motion.div>
            )}

            {/* STUDENT PROFILE */}
            {step === 'profile' && role === 'student' && (
              <motion.div key="student-profile" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.18 }}>
                <h2 className="font-display text-2xl font-bold tracking-tight">Tell us about your studies</h2>
                <p className="mt-1.5 text-sm text-gray-500">This helps us match you with the right tutors and lessons.</p>
                <div className="mt-6 space-y-5">
                  <div>
                    <label className="mb-2 block text-sm font-medium text-gray-700">Are you affiliated with a school?</label>
                    <div className="grid grid-cols-3 gap-2">
                      {([{ v: 'attend', l: 'Yes, attend' }, { v: 'teach', l: 'Yes, teach' }, { v: 'no', l: 'No' }] as const).map((o) => (
                        <button key={o.v} type="button" onClick={() => { setAffiliation(o.v); setStudentInstitution(null); }}
                          className={cn('rounded-xl border px-3 py-2.5 text-sm font-medium transition',
                            affiliation === o.v ? 'border-itutor-green bg-itutor-green text-white' : 'border-gray-200 hover:border-itutor-green/40')}>
                          {o.l}
                        </button>
                      ))}
                    </div>
                  </div>
                  {(affiliation === 'attend' || affiliation === 'teach') && (
                    <div>
                      <label className="mb-1.5 block text-sm font-medium text-gray-700">School <span className="text-gray-400 font-normal">(optional)</span></label>
                      <InstitutionAutocomplete
                        selectedInstitution={studentInstitution}
                        onChange={setStudentInstitution}
                        filters={{ institution_level: 'secondary' }}
                        disabled={loading}
                        placeholder="Type to search (e.g. PERS, Presentation, QRC)..."
                        required={false}
                        hideDefaultHint
                      />
                    </div>
                  )}
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-gray-700">Year level <span className="text-red-500">*</span></label>
                    <select value={year} onChange={(e) => setYear(e.target.value)}
                      className="w-full rounded-lg border border-gray-200 px-3 py-2.5 text-sm outline-none transition focus:border-itutor-green focus:ring-2 focus:ring-green-100">
                      <option value="">Select your year</option>
                      {YEAR_LEVELS.map((y) => <option key={y.value} value={y.value}>{y.label}</option>)}
                    </select>
                  </div>
                  <button onClick={handleStudentProfile} disabled={loading}
                    className="w-full rounded-xl bg-itutor-green py-3 text-sm font-bold text-white transition hover:bg-emerald-700 disabled:opacity-40">
                    {loading ? <Loader2 className="mx-auto h-4 w-4 animate-spin" /> : 'Complete profile'}
                  </button>
                </div>
              </motion.div>
            )}

            {/* TUTOR PROFILE */}
            {step === 'profile' && role === 'tutor' && (
              <motion.div key="tutor-profile" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.18 }}>
                <div className="flex flex-col items-center text-center">
                  <div className="grid h-14 w-14 place-items-center rounded-2xl bg-itutor-green text-white shadow-lg">
                    <Lightbulb className="h-6 w-6" />
                  </div>
                  <h2 className="mt-4 font-display text-2xl font-bold">Set up your tutor profile</h2>
                  <p className="mt-1.5 text-sm text-gray-500">Add the levels you teach and your subjects.</p>
                </div>
                <div className="mt-6 space-y-5">
                  <div className="rounded-2xl p-4 ring-1 ring-itutor-green/20" style={{ backgroundColor: 'rgba(25,147,86,0.05)' }}>
                    <label className="text-sm font-semibold text-gray-800">Teaching Levels <span className="text-red-500">*</span></label>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {TUTOR_LEVELS.map((l) => {
                        const active = tLevels.includes(l.value);
                        return (
                          <button key={l.value} type="button" onClick={() => toggleLevel(l.value)}
                            className={cn('rounded-full border px-4 py-1.5 text-sm font-semibold transition',
                              active ? 'border-itutor-green bg-itutor-green text-white' : 'border-gray-200 bg-white hover:border-itutor-green/40')}>
                            {l.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  {tLevels.some((l) => l !== 'sea') && (
                    <div className="rounded-2xl border border-gray-200 bg-white p-4">
                      <label className="text-sm font-semibold text-gray-800">Subjects you can teach <span className="text-red-500">*</span></label>
                      <div className="relative mt-3">
                        <input value={tQuery} onChange={(e) => setTQuery(e.target.value)}
                          placeholder="Type subject name (e.g. CSEC Math, CAPE Physics)…"
                          className="w-full rounded-lg border border-gray-200 px-3 py-2.5 text-sm outline-none transition focus:border-itutor-green focus:ring-2 focus:ring-green-100" />
                        {tQuery.trim() && (
                          <ul className="absolute left-0 right-0 top-full z-20 mt-1 max-h-48 overflow-y-auto rounded-lg border border-gray-200 bg-white shadow-lg">
                            {filteredTutorSubjects.length === 0
                              ? <li className="px-3 py-2 text-sm text-gray-400">No matches</li>
                              : filteredTutorSubjects.map((s) => (
                                <li key={s}>
                                  <button type="button" onClick={() => addTutorSubject(s)}
                                    className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-gray-50">
                                    {s}<span className="text-xs text-gray-400">Add</span>
                                  </button>
                                </li>
                              ))}
                          </ul>
                        )}
                      </div>
                      {tSubjects.length > 0 && (
                        <div className="mt-3 flex flex-wrap gap-2">
                          {tSubjects.map((s) => (
                            <span key={s} className="inline-flex items-center gap-1.5 rounded-full bg-gray-100 px-3 py-1 text-xs font-medium">
                              {s}
                              <button type="button" onClick={() => removeTutorSubject(s)} className="text-gray-400 hover:text-gray-700">
                                <XIcon className="h-3 w-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  <button onClick={handleTutorProfile} disabled={loading ||
                    tLevels.length === 0 || (tLevels.some((l) => l !== 'sea') && tSubjects.length === 0)}
                    className="w-full rounded-xl bg-itutor-green py-3 text-sm font-bold text-white transition hover:bg-emerald-700 disabled:opacity-40">
                    {loading ? <Loader2 className="mx-auto h-4 w-4 animate-spin" /> : 'Complete Profile'}
                  </button>
                </div>
              </motion.div>
            )}

            {/* PROFILE PICTURE */}
            {step === 'photo' && userId && (
              <motion.div key="photo" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.18 }}>
                <ProfilePhotoStep
                  userId={userId}
                  role={role === 'tutor' ? 'tutor' : 'student'}
                  onSaved={() => router.push(destination)}
                  onSkip={() => router.push(destination)}
                />
              </motion.div>
            )}

          </AnimatePresence>
        </div>
      </div>
    </main>
  );
}

export default function CompleteRolePage() {
  return (
    <AppleNameGate>
      <CompleteRole />
    </AppleNameGate>
  );
}
