'use client';

/**
 * The teacher path before the account exists, from the Figma "Sign up and Log
 * in" set (student file rwytRx6xmRHf4AMzpxAznd):
 *
 *   TO01 welcome            64:8454  "Teach Caribbean students your way"
 *   TO02 subjects, levels   64:8524  step 1 of 3
 *   TO03 how you teach      64:8609  step 2 of 3
 *   TO04 create account     64:8687  step 3 of 3 — the existing /signup?role=tutor
 *
 * Teacher gold (#f5a524) is this path's colour, as green is the student's and
 * navy the parent's. The answers wait on the device (lib/native/teachIntake)
 * and prefill the teacher profile step after sign-up.
 */

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ArrowRight, Check, User, UsersThree, Wallet } from '@phosphor-icons/react';
import '@/components/ui/ds-tokens.css';
import { DS_ROOT_CLASS } from '@/components/ui';
import { cn } from '@/lib/utils';
import { SAFE_AREA_PADDING, SystemBarBackdrop } from '@/components/ui/SystemBars';
import { AuthButton, AuthField, AuthInput, ULink } from '@/components/auth/v2/AuthKit';
import { TUTOR_SUBJECT_LIST, levelsForTutorSubject } from '@/components/auth/useSignupFlow';
import { CARD, FitArt, Sticker, Tag } from './IntroParts';
import {
  TEACH_LOWER_SCHOOL,
  readTeachIntake,
  writeTeachIntake,
  type TeachFormat,
  type TeachOccupation,
} from '@/lib/native/teachIntake';

const GOLD = '#f5a524';

/** `?redirect=` rides through every step so a link the teacher arrived by still wins at the end. */
function carry(redirect: string | null): string {
  return redirect && redirect.startsWith('/') && !redirect.startsWith('//') ? `?redirect=${encodeURIComponent(redirect)}` : '';
}

/* ─── TO01 ─── */

export function TeachWelcome({ redirect }: { redirect: string | null }) {
  return (
    <div className={cn(DS_ROOT_CLASS, SAFE_AREA_PADDING, 'flex h-[100dvh] flex-col font-body text-ink')} style={{ background: GOLD }}>
      <div className="mx-auto flex h-full w-full max-w-[440px] flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
          <FitArt>
            <div className={cn(CARD, 'left-[20px] top-[54px] w-[182px]')}>
              <div className="h-[236px] w-full overflow-hidden">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/brand/app/ramdeen.jpg" alt="" className="block h-full max-w-none" style={{ width: '150.66%', marginLeft: '-25.33%' }} />
              </div>
              <div className="flex flex-col gap-[6px] border-t-2 border-ink px-[11px] pb-[11px] pt-[9px]">
                <span className="text-[16px] font-extrabold">Mr Ramdeen</span>
                <span className="self-start"><Tag>TEACHER</Tag></span>
              </div>
            </div>
            <div className={cn(CARD, 'left-[218px] top-[106px] w-[152px]')}>
              <div className="h-[140px] w-full overflow-hidden">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/brand/app/maloney.jpg" alt="" className="block w-full max-w-none" style={{ height: '105.71%', marginTop: '-1.14%' }} />
              </div>
              <div className="flex flex-col gap-[6px] border-t-2 border-ink px-[11px] pb-[11px] pt-[9px]">
                <span className="text-[16px] font-extrabold">Ms Maloney</span>
                <span className="self-start"><Tag>GEOGRAPHY</Tag></span>
              </div>
            </div>
            <Sticker className="left-[155px] top-[25px] bg-white" rotate={-5}>iTUTOR VERIFIED</Sticker>
            <div className={cn(CARD, 'left-[92px] top-[380px] flex w-[270px] items-center gap-3 px-3 py-[10px] shadow-[0_4px_0_#123217]')}>
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[8px] bg-[#123217] text-[#32d270]">
                <Wallet size={22} weight="bold" />
              </span>
              <span className="flex min-w-0 flex-col gap-[2px]">
                <span className="text-[16px] font-extrabold">Paid in TTD</span>
                <span className="text-[14px] text-ink-muted">Group classes and 1:1 lessons</span>
              </span>
            </div>
          </FitArt>
          <h1 className="px-5 pt-[10px] font-display text-[35px] font-extrabold leading-[36.4px] tracking-[-0.35px]">
            <span className="block">Teach</span>
            <span className="block">Caribbean</span>
            <span className="block">students your</span>
            <span className="block">way</span>
          </h1>
        </div>
        <div className="shrink-0 px-5 pb-[22px] pt-3">
          <AuthButton tone="ink" href={`/app/teach/subjects${carry(redirect)}`}>
            Apply to teach
            <ArrowRight size={20} weight="bold" aria-hidden />
          </AuthButton>
          <div className="flex justify-center pt-[10px]">
            <ULink href="/login">Log in</ULink>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ─── shared by TO02 / TO03 ─── */

function Step({ n, children, footer }: { n: 1 | 2; children: React.ReactNode; footer: React.ReactNode }) {
  const router = useRouter();
  return (
    <div className={cn(DS_ROOT_CLASS, SAFE_AREA_PADDING, 'flex min-h-[100dvh] flex-col bg-surface-page font-body text-ink')}>
      <SystemBarBackdrop className="bg-surface-page" />
      <div className="mx-auto flex w-full max-w-[440px] flex-1 flex-col">
        <div className="flex h-[60px] shrink-0 items-center gap-3 pl-1 pr-4">
          <button
            type="button"
            onClick={() => router.back()}
            aria-label="Back"
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-ink"
          >
            <ArrowLeft size={22} weight="bold" aria-hidden />
          </button>
          <div
            className="h-[14px] flex-1 overflow-hidden rounded-[7px] border-2 border-ink bg-surface-card"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={3}
            aria-valuenow={n}
            aria-label={`Step ${n} of 3`}
          >
            <div className="h-full border-r-2 border-ink" style={{ width: `${(n / 3) * 100}%`, background: GOLD }} />
          </div>
          <span className="text-[15px] font-extrabold tabular-nums">{n}/3</span>
        </div>
        <main className="flex flex-1 flex-col gap-3 px-4 pb-6 pt-2">
          {children}
          <div className="flex-1" />
          {footer}
        </main>
      </div>
    </div>
  );
}

const Title = ({ children }: { children: React.ReactNode }) => (
  <h1 className="font-display text-[32px] font-extrabold leading-[33.6px] tracking-[-0.32px]">{children}</h1>
);

function GoldContinue({ onClick, disabled, label = 'Continue' }: { onClick: () => void; disabled?: boolean; label?: string }) {
  return (
    <AuthButton tone="tutor" onClick={onClick} disabled={disabled}>
      {label}
      <ArrowRight size={20} weight="bold" aria-hidden />
    </AuthButton>
  );
}

function Chip({ label, on, onClick }: { label: string; on: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        'inline-flex min-h-[44px] items-center gap-2 rounded-full px-[14px] text-[15px] font-extrabold',
        'focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink',
        on ? 'bg-ink text-on-ink' : 'bg-[#e2e7df] text-ink'
      )}
    >
      {on ? <Check size={14} weight="bold" aria-hidden /> : null}
      {label}
    </button>
  );
}

const toggle = <T,>(list: T[], v: T): T[] => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

/* ─── TO02 ─── */

export function TeachSubjects({ redirect }: { redirect: string | null }) {
  const router = useRouter();
  const [subjects, setSubjects] = useState<string[]>([]);
  const [levels, setLevels] = useState<string[]>([]);
  const [query, setQuery] = useState('');

  // Back from TO03 keeps what was entered. After mount, so server and client agree.
  useEffect(() => {
    const saved = readTeachIntake();
    // Only full labels ("CSEC Economics") name a subject.
    setSubjects(saved.subjects.filter((s) => levelsForTutorSubject(s).length > 0));
    setLevels(saved.levels.filter((l) => l === TEACH_LOWER_SCHOOL));
  }, []);

  const typed = query.trim().toLowerCase();
  const matches = typed
    ? TUTOR_SUBJECT_LIST.filter((s) => s.toLowerCase().includes(typed) && !subjects.includes(s)).slice(0, 8)
    : [];
  const add = (subject: string) => {
    setSubjects((c) => (c.includes(subject) ? c : [...c, subject]));
    setQuery('');
  };

  const next = () => {
    writeTeachIntake({ subjects, levels });
    router.push(`/app/teach/how${carry(redirect)}`);
  };

  return (
    <Step n={1} footer={<GoldContinue onClick={next} disabled={subjects.length === 0 && levels.length === 0} />}>
      <Title>
        What do you
        <br />
        teach?
      </Title>
      <AuthField label="Subjects" htmlFor="teach-subject" hint="Type a subject, then tap it to add.">
        {subjects.length > 0 ? (
          <div className="flex flex-wrap gap-2 pb-1">
            {subjects.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSubjects((c) => c.filter((x) => x !== s))}
                aria-label={`Remove ${s}`}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-ink px-[14px] text-[15px] font-extrabold text-on-ink"
              >
                {s} <span aria-hidden>×</span>
              </button>
            ))}
          </div>
        ) : null}
        <AuthInput
          id="teach-subject"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            if (matches.length > 0) add(matches[0]);
          }}
          placeholder="e.g. CSEC Mathematics"
          autoComplete="off"
          enterKeyHint="done"
        />
        {typed ? (
          <ul className="m-0 list-none overflow-hidden rounded-[8px] border border-border-strong bg-surface-card p-0">
            {matches.length === 0 ? (
              <li className="px-[14px] py-3 text-[15px] text-ink-muted">No subject matches that.</li>
            ) : (
              matches.map((s, i) => (
                <li key={s} className={cn(i > 0 && 'border-t border-line-soft')}>
                  <button type="button" onClick={() => add(s)} className="flex min-h-[44px] w-full items-center px-[14px] text-left text-[15px] text-ink">
                    {s}
                  </button>
                </li>
              ))
            )}
          </ul>
        ) : null}
      </AuthField>
      {/* A subject's name carries its exam; Forms 1 to 3 have no subjects in the list. */}
      <h2 className="mt-2 text-[15px] font-extrabold">Levels</h2>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Levels">
        <Chip label={`I also teach ${TEACH_LOWER_SCHOOL}`} on={levels.length > 0} onClick={() => setLevels((c) => toggle(c, TEACH_LOWER_SCHOOL))} />
      </div>
    </Step>
  );
}

/* ─── TO03 ─── */

const FORMATS: { id: TeachFormat; label: string; Icon: typeof User }[] = [
  { id: 'group', label: 'Group classes', Icon: UsersThree },
  { id: 'one-to-one', label: '1:1 lessons', Icon: User },
];

const OCCUPATIONS: { id: TeachOccupation; label: string }[] = [
  { id: 'secondary-teacher', label: 'Secondary school teacher' },
  { id: 'private-tutor', label: 'Private tutor' },
  { id: 'university-student', label: 'University student' },
  { id: 'other', label: 'Something else' },
];

export function TeachHow({ redirect }: { redirect: string | null }) {
  const router = useRouter();
  const [formats, setFormats] = useState<TeachFormat[]>(['group', 'one-to-one']);
  const [occupation, setOccupation] = useState<TeachOccupation | null>(null);

  useEffect(() => {
    const saved = readTeachIntake();
    if (saved.formats.length) setFormats(saved.formats);
    setOccupation(saved.occupation);
  }, []);

  const next = () => {
    writeTeachIntake({ formats, occupation });
    // TO04: the existing teacher account form.
    router.push(`/signup?role=tutor${redirect && redirect.startsWith('/') && !redirect.startsWith('//') ? `&redirect=${encodeURIComponent(redirect)}` : ''}`);
  };

  return (
    <Step n={2} footer={<GoldContinue onClick={next} disabled={formats.length === 0 || !occupation} />}>
      <Title>
        How do you want
        <br />
        to teach?
      </Title>
      <div className="flex flex-col gap-3" role="group" aria-label="How you teach">
        {FORMATS.map(({ id, label, Icon }) => {
          const on = formats.includes(id);
          return (
            <button
              key={id}
              type="button"
              aria-pressed={on}
              onClick={() => setFormats((c) => toggle(c, id))}
              className={cn(
                'flex min-h-[64px] items-center gap-3 rounded-[10px] border-2 border-ink px-4 text-left text-[16px] font-extrabold',
                'transition-[transform,box-shadow] duration-[90ms] active:translate-y-[2px]',
                'focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-ink',
                on ? 'shadow-[0_4px_0_rgb(var(--ds-ink))] active:shadow-[0_2px_0_rgb(var(--ds-ink))]' : 'bg-surface-card shadow-[0_4px_0_rgb(var(--ds-ink))]'
              )}
              style={on ? { background: GOLD } : undefined}
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] bg-[#123217] text-[#32d270]">
                <Icon size={22} weight="regular" aria-hidden />
              </span>
              {label}
            </button>
          );
        })}
      </div>

      <h2 className="mt-2 text-[15px] font-extrabold" id="occupation-label">
        What do you do now?
      </h2>
      <div role="radiogroup" aria-labelledby="occupation-label" className="overflow-hidden rounded-[10px] border border-border-strong bg-surface-card">
        {OCCUPATIONS.map(({ id, label }, i) => {
          const on = occupation === id;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => setOccupation(id)}
              className={cn('flex min-h-[52px] w-full items-center gap-3 px-4 text-left text-[16px] font-extrabold', i > 0 && 'border-t border-line-soft')}
            >
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 border-ink">
                {on ? <span className="h-[10px] w-[10px] rounded-full bg-ink" /> : null}
              </span>
              {label}
            </button>
          );
        })}
      </div>
    </Step>
  );
}
