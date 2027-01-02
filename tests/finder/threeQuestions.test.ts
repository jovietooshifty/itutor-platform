import { describe, expect, it } from 'vitest';
import {
  activeFilters,
  classPasses,
  filterToRemove,
  NO_FILTERS,
  tutorPasses,
  withoutFilter,
  type ResultFilters,
} from '@/lib/finder/filters';
import { questionSequence, STEP, validateAnswers } from '@/lib/finder/wizard';
import {
  isFinderResultsPath,
  resultsForRemovedStep,
  signupToSeeMatches,
} from '@/lib/finder/links';
import { availabilityBlocksOf, blockFor } from '@/lib/matching/availability';

const saturday = { blocks: ['saturday_morning' as const], price: 350, classFormat: 'online' };
const pricey = { blocks: ['weekday_evening' as const], price: 700, classFormat: 'physical' };
const untimed = { blocks: [], price: null, classFormat: null };
const all = [saturday, pricey, untimed];

const filters = (over: Partial<ResultFilters>): ResultFilters => ({ ...NO_FILTERS, ...over });
const passing = (f: ResultFilters) => all.filter((c) => classPasses(c, f));

describe('result filters', () => {
  it('hides nothing until a filter is chosen', () => {
    expect(passing(NO_FILTERS)).toEqual(all);
    expect(activeFilters(NO_FILTERS)).toEqual([]);
  });

  it('each filter narrows the list', () => {
    expect(passing(filters({ blocks: ['saturday_morning'] }))).toEqual([saturday]);
    expect(passing(filters({ budget: '400_600' }))).toEqual([saturday, untimed]);
    expect(passing(filters({ delivery: 'in_person' }))).toEqual([pricey]);
  });

  it('names the one filter whose removal brings back the most', () => {
    const f = filters({ blocks: ['saturday_morning'], delivery: 'in_person' });
    expect(passing(f)).toEqual([]);
    expect(filterToRemove(all, f, classPasses)).toEqual({ key: 'availability', count: 1 });
    expect(passing(withoutFilter(f, 'availability'))).toEqual([pricey]);
  });

  it('names no filter when removing one is not enough', () => {
    const f = filters({ blocks: ['sunday_morning'], budget: 'under_200', delivery: 'in_person' });
    expect(filterToRemove(all, f, classPasses)).toBeNull();
  });

  it('narrows 1:1 tutors by time only', () => {
    const tutor = { blocks: ['weekday_evening' as const] };
    expect(tutorPasses(tutor, filters({ budget: 'under_200', delivery: 'in_person' }))).toBe(true);
    expect(tutorPasses(tutor, filters({ blocks: ['saturday_morning'] }))).toBe(false);
  });
});

describe('the three questions', () => {
  it('asks who, level and subjects, at most', () => {
    expect(questionSequence({ askRole: true, askLevel: true })).toEqual([STEP.ROLE, STEP.LEVEL, STEP.SUBJECT]);
  });

  it('asks a signed-in student with a saved level for subjects only', () => {
    expect(questionSequence({ askRole: false, askLevel: false })).toEqual([STEP.SUBJECT]);
  });

  it('saves a run with no time, format or budget', () => {
    expect(validateAnswers({ role: 'parent', level: 'FORM_4', subjects: ['Mathematics'] })).toBeNull();
  });

  it('still rejects junk in the optional answers', () => {
    const base = { role: 'student', level: 'CAPE', subjects: ['Mathematics'] };
    expect(validateAnswers({ ...base, availabilityBlocks: ['midnight'] })).toBe('availabilityBlocks');
    expect(validateAnswers({ ...base, budgetBand: 'free' })).toBe('budgetBand');
  });
});

describe('old links', () => {
  it('open the results with that filter', () => {
    expect(resultsForRemovedStep('1')).toBe('/find/results?sheet=availability');
    expect(resultsForRemovedStep('3')).toBe('/find/results?sheet=delivery');
    expect(resultsForRemovedStep('4')).toBe('/find/results?sheet=budget');
    expect(resultsForRemovedStep('2')).toBe('/find/results');
  });

  it('leave the remaining questions alone', () => {
    expect(resultsForRemovedStep(undefined)).toBeNull();
    expect(resultsForRemovedStep('-1')).toBeNull();
    expect(resultsForRemovedStep('0')).toBeNull();
  });

  it('keep the filter through sign-up', () => {
    const url = new URL(signupToSeeMatches('parent', '?sheet=budget'), 'https://x.test');
    expect(url.searchParams.get('redirect')).toBe('/find/results?sheet=budget');
    expect(isFinderResultsPath(url.searchParams.get('redirect'))).toBe(true);
  });
});

describe('time blocks', () => {
  it('puts a day and time of day in one block', () => {
    expect(blockFor(6, 'morning')).toBe('saturday_morning');
    expect(blockFor(3, 'evening')).toBe('weekday_evening');
    expect(blockFor(0, 'evening')).toBeNull();
    expect(availabilityBlocksOf({ day: 6, time: '10:00' } as never)).toEqual(['saturday_morning']);
  });
});
