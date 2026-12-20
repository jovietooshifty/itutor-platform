'use client';

/**
 * The Phase 2 screens of the Welcome back flow: one thing per screen, asked only
 * when it is missing. Each screen saves through a path that already exists (or the
 * flow's own step route for plain profile columns) and tells the flow when it is
 * done. Built from the same kit as the new-UI sign-up screens.
 *
 * Next is disabled until the answer is valid. The reason shows under the field once
 * the user has touched it, with a quick shake that reduced motion turns off.
 */

import { useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { motion, useReducedMotion } from 'framer-motion';
import { AUTH_INPUT_CLASS, AuthAlert, AuthButton, AuthField, AuthInput, AuthSelect, ULink } from '@/components/auth/v2/AuthKit';
import { Chip } from '@/components/auth/v2/SignupV2';
import SchoolPickerV2 from '@/components/auth/v2/SchoolPickerV2';
import CountrySelect from '@/components/CountrySelect';
import { YEAR_LEVELS } from '@/components/auth/useSignupFlow';
import type { Institution } from '@/lib/hooks/useInstitutionsSearch';
import { LessonCard, type ExploreLesson } from '@/components/parent/v2/ParentExploreV2';
import { supabase } from '@/lib/supabase/client';
import { classCardFromGroup } from '@/lib/welcome/classPreview';
import { suggestClassName, welcomeClassNameError } from '@/lib/welcome/className';
import { addressMissing, COUNTRIES, EMPTY_ADDRESS, sanitizeAddress, TT_REGIONS, type PayoutAddress } from '@/lib/tutor/payoutAddress';
import { parseCountry, parseFullName, parsePhone } from '@/lib/welcome/answers';
import type { WelcomeStep } from '@/lib/welcome/plan';

export interface StepProps {
  step: WelcomeStep;
  /** The answer is saved: go to the next screen. */
  onDone: () => void;
  /** An optional step was skipped. */
  onSkip: () => void;
}

/** Save one plain-column answer through the flow's own route. Returns an error message, or null. */
async function saveStep(step: string, answer: unknown): Promise<string | null> {
  try {
    const res = await fetch('/api/welcome-back', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ step, answer }),
    });
    if (res.ok) return null;
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    // The route's validation messages are written for people; its codes are not.
    return json.error && json.error.includes(' ') ? json.error : 'We could not save that. Please try again.';
  } catch {
    return 'We could not save that. Check your connection and try again.';
  }
}

/** The frame every screen shares: title, lead, the fields, one reason, Next, and Skip when allowed. */
function StepShell({
  title,
  lead,
  error,
  canContinue,
  busy,
  onContinue,
  continueLabel = 'Next',
  onSkip,
  children,
}: {
  title: string;
  lead?: ReactNode;
  error?: string | null;
  canContinue: boolean;
  busy: boolean;
  onContinue: () => void;
  continueLabel?: string;
  /** Present only for a step that can be skipped. */
  onSkip?: () => void;
  children: ReactNode;
}) {
  const reduce = useReducedMotion();
  return (
    <form
      className="flex flex-col gap-[14px] md:gap-[18px]"
      onSubmit={(e) => {
        e.preventDefault();
        if (canContinue && !busy) onContinue();
      }}
    >
      <h1 className="font-display text-[30px] font-extrabold leading-[1.1] tracking-[-0.3px] text-ink md:text-[40px] md:tracking-[-0.5px]">{title}</h1>
      {lead ? <p className="-mt-1 text-[16px] leading-[1.4] text-ink-muted md:text-[19px]">{lead}</p> : null}
      {children}
      {error ? (
        <motion.div
          key={error}
          animate={reduce ? undefined : { x: [0, -8, 8, -6, 6, 0] }}
          transition={{ duration: 0.28 }}
        >
          <AuthAlert>{error}</AuthAlert>
        </motion.div>
      ) : null}
      <div className="flex flex-col gap-1 pt-2 md:mt-4">
        <AuthButton type="submit" disabled={!canContinue} busy={busy}>
          {continueLabel}
        </AuthButton>
        {onSkip ? (
          <div className="flex justify-center">
            <ULink onClick={onSkip}>Skip for now</ULink>
          </div>
        ) : null}
      </div>
    </form>
  );
}

/** Run a save, track busy and the server's error, move on when it worked. */
function useSave(onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const run = async (save: () => Promise<string | null>) => {
    setBusy(true);
    setServerError(null);
    const err = await save();
    if (err) {
      setServerError(err);
      setBusy(false);
      return;
    }
    onDone();
  };
  return { busy, serverError, setServerError, run };
}

// ── Full name ──────────────────────────────────────────────────────────────
export function FullNameScreen({ step, onDone }: StepProps) {
  const [first, setFirst] = useState(step.prefill?.first ?? '');
  const [last, setLast] = useState(step.prefill?.last ?? '');
  const [touched, setTouched] = useState(false);
  const { busy, serverError, run } = useSave(onDone);
  const parsed = parseFullName({ first, last });
  const shown = serverError ?? (touched && !parsed.ok ? parsed.error : null);
  return (
    <StepShell
      title="What is your full name?"
      lead="Families and tutors see this name, so it helps to use your real one."
      error={shown}
      canContinue={parsed.ok}
      busy={busy}
      onContinue={() => run(() => saveStep('full_name', { first, last }))}
    >
      <AuthField label="First name" htmlFor="wb-first">
        <AuthInput id="wb-first" value={first} onChange={(e) => setFirst(e.target.value)} onBlur={() => setTouched(true)} autoComplete="given-name" />
      </AuthField>
      <AuthField label="Last name" htmlFor="wb-last">
        <AuthInput id="wb-last" value={last} onChange={(e) => setLast(e.target.value)} onBlur={() => setTouched(true)} autoComplete="family-name" />
      </AuthField>
    </StepShell>
  );
}

// ── Phone ──────────────────────────────────────────────────────────────────
export function PhoneScreen({ step, onDone, onSkip }: StepProps) {
  const [phone, setPhone] = useState('');
  const [touched, setTouched] = useState(false);
  const { busy, serverError, run } = useSave(onDone);
  const parsed = parsePhone({ phone });
  const shown = serverError ?? (touched && !parsed.ok ? parsed.error : null);
  return (
    <StepShell
      title="What is your phone number?"
      lead={step.required ? 'We use it to reach you about your classes and payments.' : 'Optional. We only use it to reach you about your family’s classes.'}
      error={shown}
      canContinue={parsed.ok}
      busy={busy}
      onContinue={() => run(() => saveStep('phone', { phone }))}
      onSkip={step.required ? undefined : onSkip}
    >
      <AuthField label="Phone number" htmlFor="wb-phone" hint="Start with your country code, like +1 868 555 1234.">
        <AuthInput
          id="wb-phone"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          placeholder="+1 868 555 1234"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          onBlur={() => setTouched(true)}
          invalid={touched && !parsed.ok}
        />
      </AuthField>
    </StepShell>
  );
}

// ── Verification ───────────────────────────────────────────────────────────
const SKIP_KEY = 'itutor.welcome.skipped';

/** Remember, for this tab, that a step was handed off or skipped, so reloading does not ask again. */
export function rememberSkipped(id: string) {
  try {
    const set = new Set<string>(JSON.parse(sessionStorage.getItem(SKIP_KEY) ?? '[]'));
    set.add(id);
    sessionStorage.setItem(SKIP_KEY, JSON.stringify([...set]));
  } catch {
    /* private mode: the step simply shows again */
  }
}

export function readSkipped(): string[] {
  try {
    return JSON.parse(sessionStorage.getItem(SKIP_KEY) ?? '[]');
  } catch {
    return [];
  }
}

export function VerificationScreen({ step, onDone }: StepProps) {
  const router = useRouter();
  const status = step.verificationStatus ?? null;
  const inProgress = step.verificationV2Status === 'IN_PROGRESS';
  const inReview = status === 'PENDING' || status === 'PROCESSING';
  const again = status === 'REVERIFICATION_REQUIRED';

  const copy = again
    ? { title: 'Please verify again', lead: 'This is not a rejection. We upgraded verification, and your iTutor Verified badge is hidden until you finish.', go: 'Verify now' }
    : inReview
      ? { title: 'Your application is in review', lead: 'We will let you know as soon as there is news.', go: null }
      : inProgress
        ? { title: 'Pick up where you left off', lead: 'You started verifying. It takes a few minutes to finish.', go: 'Continue' }
        : status === 'REJECTED' || status === 'REVOKED'
          ? { title: 'Verification', lead: 'You can apply again with the new, quicker steps.', go: 'Verify now' }
          : { title: 'Get verified', lead: 'Verified teachers get a badge families trust. It takes a few minutes.', go: 'Start' };

  const handOff = () => {
    // The verification pages are outside the flow. Mark this step done so that coming
    // back (the gate returns pending users here) carries on at the next step.
    rememberSkipped('verification');
    router.push('/tutor/verification-v2');
  };

  return (
    <StepShell
      title={copy.title}
      lead={copy.lead}
      canContinue
      busy={false}
      continueLabel={copy.go ?? 'Next'}
      onContinue={copy.go ? handOff : onDone}
      onSkip={copy.go ? onDone : undefined}
    >
      <span />
    </StepShell>
  );
}

// ── Rename class ───────────────────────────────────────────────────────────
type PreviewState = { group: Record<string, any>; tutor: { id: string; name: string; avatarUrl: string | null } } | null;

export function RenameClassScreen({ step, onDone }: StepProps) {
  const target = step.classToRename;
  const [name, setName] = useState('');
  const [preview, setPreview] = useState<PreviewState>(null);
  const [fullName, setFullName] = useState('');
  const [touched, setTouched] = useState(false);
  const { busy, serverError, run } = useSave(onDone);

  // The class as it is stored and the tutor's name as they just entered it. The
  // suggestion is built from those two, and replaces the old name in the box when
  // that name would not pass anyway.
  useEffect(() => {
    if (!target) return;
    let live = true;
    (async () => {
      try {
        const { data: auth } = await supabase.auth.getUser();
        const uid = auth.user?.id;
        if (!uid) return;
        const [{ data: g }, { data: p }] = await Promise.all([
          supabase.from('groups').select('*').eq('id', target.id).maybeSingle(),
          supabase.from('profiles').select('full_name, display_name, avatar_url').eq('id', uid).maybeSingle(),
        ]);
        if (!live || !g) return;
        const full = ((p as any)?.full_name || (p as any)?.display_name || '').trim();
        setFullName(full);
        setPreview({ group: g, tutor: { id: uid, name: full || 'You', avatarUrl: (p as any)?.avatar_url ?? null } });
        setName((cur) => (cur ? cur : suggestClassName({ fullName: full, subject: (g as any).subject, level: (g as any).form_level || (g as any).difficulty })));
      } catch {
        /* the card is a courtesy: the name box still works without it */
      }
    })();
    return () => {
      live = false;
    };
  }, [target]);

  if (!target) return null;
  const suggestion = preview
    ? suggestClassName({ fullName, subject: preview.group.subject, level: preview.group.form_level || preview.group.difficulty })
    : null;
  const problem = welcomeClassNameError(name, target.name);
  const shown = serverError ?? (touched && problem ? problem : null);
  const card: ExploreLesson | null = preview ? classCardFromGroup(preview.group, preview.tutor, name.trim() || target.name) : null;
  return (
    <StepShell
      title="Give your class a name"
      lead="Pick a name that tells students and parents what you teach. This is the name they see when they browse."
      error={shown}
      canContinue={!problem}
      busy={busy}
      onContinue={() =>
        run(async () => {
          try {
            const res = await fetch(`/api/groups/${target.id}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: name.trim() }),
            });
            if (res.ok) return null;
            const json = (await res.json().catch(() => ({}))) as { error?: string };
            return json.error ?? 'We could not rename the class. Please try again.';
          } catch {
            return 'We could not rename the class. Check your connection and try again.';
          }
        })
      }
    >
      <AuthField label="Class name" htmlFor="wb-class">
        <AuthInput id="wb-class" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => setTouched(true)} invalid={touched && !!problem} />
      </AuthField>
      {suggestion && name.trim() !== suggestion ? (
        <button
          type="button"
          onClick={() => setName(suggestion)}
          className="-mt-1 w-fit rounded-full bw-hair border-border bg-surface-card px-4 py-2 text-left text-[15px] font-bold text-ink md:text-[16px]"
        >
          Suggested: {suggestion}
        </button>
      ) : null}
      {card ? (
        <div className="flex flex-col gap-2">
          <span className="text-[13px] font-extrabold uppercase tracking-[0.06em] text-ink-muted">How it looks on the marketplace</span>
          <div className="pointer-events-none max-w-[360px]" aria-hidden>
            <LessonCard lesson={card} enrolled={false} href="#" />
          </div>
        </div>
      ) : null}
    </StepShell>
  );
}

// ── School ─────────────────────────────────────────────────────────────────
export function SchoolScreen({ onDone, onSkip, role }: StepProps & { role: 'tutor' | 'student' | 'parent' }) {
  const [school, setSchool] = useState<Institution | null>(null);
  const { busy, serverError, run } = useSave(onDone);
  return (
    <StepShell
      title={role === 'tutor' ? 'Where do you teach?' : 'Which school do you go to?'}
      lead="Optional. It helps us show you people and classes from your school."
      error={serverError}
      canContinue={!!school}
      busy={busy}
      onContinue={() => school && run(() => saveStep('school', { institutionId: school.id }))}
      onSkip={onSkip}
    >
      <SchoolPickerV2
        value={school}
        onChange={setSchool}
        label={role === 'tutor' ? 'School you teach at (optional)' : 'School (optional)'}
      />
    </StepShell>
  );
}

// ── Payout address ─────────────────────────────────────────────────────────
export function PayoutAddressScreen({ step, onDone }: StepProps) {
  const [a, setA] = useState<PayoutAddress>({ ...EMPTY_ADDRESS });
  const [touched, setTouched] = useState(false);
  const { busy, serverError, run } = useSave(onDone);
  const set = (k: keyof PayoutAddress) => (e: { target: { value: string } }) => setA((p) => ({ ...p, [k]: e.target.value }));
  const problem = addressMissing(sanitizeAddress(a));
  const shown = serverError ?? (touched && problem ? problem : null);
  return (
    <StepShell
      title={step.payoutLast4 ? `What is the billing address for the card ending in ${step.payoutLast4}?` : 'What is the billing address for your payout card?'}
      lead="This is the address your bank has on file for it. It is kept with your payout details, and only you and our payments team can see it."
      error={shown}
      canContinue={!problem}
      busy={busy}
      onContinue={() =>
        run(async () => {
          try {
            const res = await fetch('/api/tutor/payout-address', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ address: sanitizeAddress(a) }),
            });
            if (res.ok) return null;
            const json = (await res.json().catch(() => ({}))) as { error?: string };
            return json.error && json.error.includes(' ') ? json.error : 'We could not save your address. Please try again.';
          } catch {
            return 'We could not save your address. Check your connection and try again.';
          }
        })
      }
    >
      <AuthField label="Address line 1" htmlFor="wb-a1">
        <AuthInput id="wb-a1" value={a.line1} onChange={set('line1')} onBlur={() => setTouched(true)} autoComplete="address-line1" />
      </AuthField>
      <AuthField label="Address line 2 (optional)" htmlFor="wb-a2">
        <AuthInput id="wb-a2" value={a.line2} onChange={set('line2')} autoComplete="address-line2" />
      </AuthField>
      <AuthField label="City, town or village" htmlFor="wb-city">
        <AuthInput id="wb-city" value={a.city} onChange={set('city')} onBlur={() => setTouched(true)} autoComplete="address-level2" />
      </AuthField>
      <AuthField label="Region" htmlFor="wb-region">
        <AuthSelect id="wb-region" value={a.region} onChange={set('region')}>
          <option value="">Choose a region</option>
          {TT_REGIONS.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </AuthSelect>
      </AuthField>
      <AuthField label="Postcode (optional)" htmlFor="wb-post">
        <AuthInput id="wb-post" value={a.postcode} onChange={set('postcode')} autoComplete="postal-code" />
      </AuthField>
      <AuthField label="Country" htmlFor="wb-country">
        <AuthSelect id="wb-country" value={a.country} onChange={set('country')}>
          {COUNTRIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </AuthSelect>
      </AuthField>
    </StepShell>
  );
}

// ── Year level ─────────────────────────────────────────────────────────────
export function YearLevelScreen({ onDone }: StepProps) {
  const [year, setYear] = useState('');
  const { busy, serverError, run } = useSave(onDone);
  return (
    <StepShell
      title="What year are you in?"
      lead="We use it to show you classes that fit."
      error={serverError}
      canContinue={!!year}
      busy={busy}
      onContinue={() => run(() => saveStep('year_level', { yearLevel: year }))}
    >
      <div className="flex flex-wrap gap-2">
        {YEAR_LEVELS.map((y) => (
          <Chip key={y.value} on={year === y.value} onClick={() => setYear(y.value)}>
            {y.label}
          </Chip>
        ))}
      </div>
    </StepShell>
  );
}

// ── Country ────────────────────────────────────────────────────────────────
export function CountryScreen({ onDone }: StepProps) {
  const [country, setCountry] = useState('');
  const { busy, serverError, run } = useSave(onDone);
  return (
    <StepShell
      title="Where do you live?"
      lead="It helps us show prices and times that make sense for you."
      error={serverError}
      canContinue={parseCountry({ country }).ok}
      busy={busy}
      onContinue={() => run(() => saveStep('country', { country }))}
    >
      <AuthField label="Country" htmlFor="wb-cty">
        <CountrySelect value={country} onChange={setCountry} className={`${AUTH_INPUT_CLASS} ${country ? '' : 'text-ink-muted'}`} />
      </AuthField>
    </StepShell>
  );
}
