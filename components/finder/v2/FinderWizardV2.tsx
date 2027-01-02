'use client';

/**
 * The Finder questionnaire in the new UI (Figma OB05/OB07/PO01/PO03).
 *
 * PRESENTATION ONLY. Every piece of state, the URL-driven step, the answer
 * hydration, the submit and the analytics stay in FinderWizard, which hands
 * them down here when the new UI is on. That keeps one implementation of the
 * rules its header comment lists instead of two that could drift.
 *
 * Three questions: who, level, subjects. The first two move on at a tap; the
 * subjects are multi-select and end with "See classes".
 */

import type { ReadonlyURLSearchParams } from 'next/navigation';
import type { ReactNode, Ref } from 'react';
import { Award, BookOpen, GraduationCap, Search, Trophy } from 'lucide-react';
import {
  FINDER_LEVEL_LABELS,
  MAX_SUBJECTS,
  QUESTIONNAIRE_LEVELS,
  STEP,
  type CanonicalLevel,
  type FinderAnswers,
} from '@/lib/finder/wizard';
import { cn } from '@/lib/utils';
import {
  FinderButton,
  FinderFrame,
  FinderLead,
  FinderLink,
  FinderTitle,
  FinderTopBar,
  OptionCard,
  SubjectList,
  SubjectRow,
  type FinderTone,
} from './FinderKit';
import FinderRolePickerV2 from './FinderRolePickerV2';

const LEVEL_ICON: Record<CanonicalLevel, ReactNode> = {
  SEA: <BookOpen className="size-5" />,
  FORM_1: <GraduationCap className="size-5" />,
  FORM_2: <GraduationCap className="size-5" />,
  FORM_3: <GraduationCap className="size-5" />,
  FORM_4: <Award className="size-5" />,
  FORM_5: <Award className="size-5" />,
  CAPE: <Trophy className="size-5" />,
};

const INPUT =
  'w-full rounded-[10px] bw-bold border-ink bg-surface-card px-[14px] py-[14px] font-body text-[16px] text-ink placeholder:text-ink-muted ' +
  'focus:[outline-style:solid] focus:outline-2 focus:outline-offset-2 focus:outline-ink';

export interface FinderWizardV2Props {
  step: number;
  isParent: boolean;
  isAuthenticated: boolean;
  firstName: string | null;
  answers: FinderAnswers;
  setAnswers: (fn: (a: FinderAnswers) => FinderAnswers) => void;
  subjectOptions: string[] | null;
  subjectError: boolean;
  onRetrySubjects: () => void;
  query: string;
  setQuery: (q: string) => void;
  savedShown: string[];
  restShown: string[];
  who: string;
  index: number;
  total: number;
  answered: boolean;
  submitting: boolean;
  submitError: string | null;
  goBack: () => void;
  goToStep: (step: number) => void;
  chooseLevel: (level: CanonicalLevel) => void;
  skip: () => void;
  submit: () => void;
  headingRef: Ref<HTMLHeadingElement>;
  searchParams: ReadonlyURLSearchParams;
}

export default function FinderWizardV2(p: FinderWizardV2Props) {
  const tone: FinderTone = p.isParent ? 'parent' : 'student';
  const { step, answers, setAnswers } = p;

  let title: ReactNode = '';
  let lead: ReactNode = null;
  let body: ReactNode = null;
  let foot: ReactNode = null;

  if (step === STEP.ROLE) {
    title = 'Who are you looking for?';
    body = <FinderRolePickerV2 searchParams={p.searchParams} />;
  } else if (step === STEP.LEVEL) {
    title = p.isParent ? 'What level is your child in?' : 'What level are you in?';
    lead = "We'll only show classes that teach your syllabus.";
    body = (
      <div className="flex flex-col gap-ds-2">
        {QUESTIONNAIRE_LEVELS.map((level) => (
          <OptionCard
            key={level.value}
            tone={tone}
            icon={LEVEL_ICON[level.value]}
            label={FINDER_LEVEL_LABELS[level.value]}
            selected={answers.level === level.value}
            onSelect={() => p.chooseLevel(level.value)}
          />
        ))}
      </div>
    );
    if (p.isParent) foot = 'More than one child? Search once for each.';
  } else {
    title = 'What subjects?';
    lead = answers.level
      ? `${FINDER_LEVEL_LABELS[answers.level]} subjects. Pick up to ${MAX_SUBJECTS}.`
      : `Pick up to ${MAX_SUBJECTS}.`;
    // Multi-select: a tap toggles. "See classes" is live once one is picked.
    const pick = (subject: string) =>
      setAnswers((a) => {
        if (a.subjects.includes(subject)) return { ...a, subjects: a.subjects.filter((s) => s !== subject) };
        if (a.subjects.length >= MAX_SUBJECTS) return a;
        return { ...a, subjects: [...a.subjects, subject] };
      });
    body = (
      <div className="flex flex-col gap-ds-3">
        <div className="relative">
          <Search aria-hidden className="pointer-events-none absolute left-[14px] top-1/2 size-5 -translate-y-1/2 text-ink" />
          <label className="sr-only" htmlFor="finder-subject-search">
            Search subjects
          </label>
          <input
            id="finder-subject-search"
            type="search"
            value={p.query}
            onChange={(e) => p.setQuery(e.target.value)}
            placeholder="Search subjects"
            className={cn(INPUT, 'py-[12px] pl-[44px]')}
          />
        </div>

        {answers.level && !p.isAuthenticated ? (
          <FinderLink onClick={() => p.goToStep(STEP.LEVEL)} className="-my-2 self-start text-[14px]">
            Not {FINDER_LEVEL_LABELS[answers.level]}? Change level
          </FinderLink>
        ) : null}

        {answers.subjects.length >= MAX_SUBJECTS ? (
          <p role="status" className="text-[14px] font-extrabold text-ink">
            That is {MAX_SUBJECTS}, the most you can pick.
          </p>
        ) : null}

        {p.subjectError ? (
          <div className="rounded-[10px] bw-hair border-border bg-surface-card px-[14px] py-ds-3 text-[14px] text-ink-muted">
            We could not load subjects just now.{' '}
            <FinderLink onClick={p.onRetrySubjects} className="min-h-0 text-[14px]">
              Try again
            </FinderLink>
          </div>
        ) : p.subjectOptions === null ? (
          <div className="flex flex-col gap-ds-2" aria-label="Loading subjects">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-[60px] animate-pulse rounded-[10px] bg-surface-sunken" />
            ))}
          </div>
        ) : p.savedShown.length === 0 && p.restShown.length === 0 ? (
          <p className="py-ds-2 text-[14px] text-ink-muted">Nothing matches that. Try a shorter word.</p>
        ) : (
          <>
            {p.savedShown.length > 0 ? (
              <SubjectList>
                {p.savedShown.map((s) => (
                  <SubjectRow
                    key={s}
                    subject={s}
                    badge="You study this"
                    tone={tone}
                    selected={answers.subjects.includes(s)}
                    onSelect={() => pick(s)}
                  />
                ))}
              </SubjectList>
            ) : null}
            {p.savedShown.length > 0 && p.restShown.length > 0 ? (
              <p className="pt-ds-1 text-[12px] font-extrabold uppercase tracking-[0.06em] text-ink-muted">Other subjects</p>
            ) : null}
            {p.restShown.length > 0 ? (
              <SubjectList>
                {p.restShown.map((s) => (
                  <SubjectRow key={s} subject={s} tone={tone} selected={answers.subjects.includes(s)} onSelect={() => pick(s)} />
                ))}
              </SubjectList>
            ) : null}
          </>
        )}
      </div>
    );
  }

  return (
    <FinderFrame>
      <FinderTopBar
        tone={tone}
        onBack={p.goBack}
        progress={p.index >= 0 && p.total > 1 ? { index: p.index, total: p.total } : undefined}
      />

      <main className="flex flex-1 flex-col gap-[14px] px-5 pb-6 pt-1">
        <FinderTitle headingRef={p.headingRef}>{title}</FinderTitle>
        {lead ? <FinderLead>{lead}</FinderLead> : null}
        {p.firstName && p.index === 0 ? (
          <p className="-mt-1 text-[14px] font-extrabold text-ink">Welcome, {p.firstName}. This takes about a minute.</p>
        ) : null}
        {body}
        {foot ? <p className="text-[13px] text-ink-muted">{foot}</p> : null}

        <div className="flex-1" />

        {p.submitError ? (
          <p role="alert" className="rounded-[8px] bw-bold border-danger bg-danger-soft px-[14px] py-[10px] text-[14px] text-ink">
            {p.submitError}
          </p>
        ) : null}

        {step === STEP.SUBJECT ? (
          // Sticky so the button stays reachable under a long subject list or
          // above the soft keyboard; the page background behind it keeps the
          // last option from showing through.
          <div className="sticky bottom-[env(safe-area-inset-bottom,0px)] -mx-5 bg-surface-page px-5 pb-1 pt-ds-2">
            <FinderButton tone={tone} disabled={!p.answered || p.submitting} onClick={p.submit}>
              See classes
            </FinderButton>
          </div>
        ) : null}

        <div className="flex flex-col items-center gap-ds-1">
          <FinderLink onClick={p.skip} className="text-[14px]">
            Skip and see all classes
          </FinderLink>
          {!p.isAuthenticated ? (
            <p className="text-center text-[14px] text-ink-muted">
              Already have an account?{' '}
              <FinderLink href="/login" className="min-h-0 text-[14px]">
                Log in
              </FinderLink>
            </p>
          ) : null}
        </div>
      </main>
    </FinderFrame>
  );
}
