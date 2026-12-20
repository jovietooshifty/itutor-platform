import { describe, expect, it } from 'vitest';
import { beatAt, greetingText, msUntilNextBeat } from '@/lib/welcome/beats';

describe('welcome beats', () => {
  it('follows the spec timings', () => {
    expect(beatAt(0)).toBe('arrive');
    expect(beatAt(1199)).toBe('arrive');
    expect(beatAt(1200)).toBe('greet');
    expect(beatAt(2800)).toBe('tease');
    expect(beatAt(4499)).toBe('tease');
    expect(beatAt(4500)).toBe('invite');
    expect(beatAt(60000)).toBe('invite');
  });
  it('waits for a tap on the last beat', () => {
    expect(msUntilNextBeat('arrive', 0)).toBe(1200);
    expect(msUntilNextBeat('greet', 1500)).toBe(1300);
    expect(msUntilNextBeat('invite', 9000)).toBeNull();
  });
  it('never shows an empty or blank name', () => {
    expect(greetingText('Asha')).toBe('Welcome back, Asha');
    expect(greetingText('  ')).toBe('Welcome back');
    expect(greetingText(null)).toBe('Welcome back');
  });
});
