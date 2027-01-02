import { describe, expect, it } from 'vitest';
import { FINDER_RESULTS_PATH, newLearnerHome } from '@/lib/finder/links';

const base = { returnTo: null, hasFinderRun: false, finderEnabled: true, dashboard: '/student/dashboard' };

describe('where a new Google or Apple learner goes', () => {
  it('returns to the page they came from first', () => {
    expect(newLearnerHome({ ...base, returnTo: '/classes/1', hasFinderRun: true })).toBe('/classes/1');
  });

  it('shows the matches to someone who answered the questions', () => {
    expect(newLearnerHome({ ...base, hasFinderRun: true })).toBe(FINDER_RESULTS_PATH);
  });

  it('asks the questions of someone who has not', () => {
    expect(newLearnerHome(base)).toBe('/find?trigger=signup');
  });

  it('goes to the dashboard when the finder is switched off', () => {
    expect(newLearnerHome({ ...base, finderEnabled: false })).toBe('/student/dashboard');
  });
});
