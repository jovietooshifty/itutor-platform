import { describe, expect, it } from 'vitest';
import { subjectKey, subjectMatches, subjectsForLevel } from '@/lib/matching/subjects';

/** Just the two reads subjectsForLevel makes: curriculum names, then class subjects. */
function db(curriculum: string[], classes: { subject: string; form_level: string }[]) {
  const from = (table: string) => {
    const rows = table === 'subjects' ? curriculum.map((name) => ({ name })) : classes;
    const query: any = {
      select: () => query,
      eq: () => query,
      ilike: () => query,
      not: () => query,
      then: (done: (result: { data: unknown[] }) => unknown) => done({ data: rows }),
    };
    return query;
  };
  return { from } as any;
}

describe('subjectsForLevel', () => {
  it('lists each subject once, whatever the spelling', async () => {
    const curriculum = [
      'Biology',
      'Human and Social Biology',
      'Human & Social Biology',
      'Principles of Business',
      'Principles of Business (POB)',
      'Electronic Document Preparation and Management',
      'Electronic Document Preparation and Management (EDPM)',
    ];
    const classes = ['CSEC Biology', 'CSEC Principles of Business (POB)', 'POB', 'EDPM'].map(
      (subject) => ({ subject, form_level: 'FORM_5' })
    );

    expect(await subjectsForLevel(db(curriculum, classes), 'FORM_5')).toEqual([
      'Biology',
      'Electronic Document Preparation and Management (EDPM)',
      'Human and Social Biology',
      'Principles of Business (POB)',
    ]);
  });

  it('never offers a CSEC or CAPE subject to SEA, even from a class saved as SEA', async () => {
    const classes = ['CAPE Applied Mathematics', 'CSEC Physics', 'SEA Science'].map((subject) => ({
      subject,
      form_level: 'SEA',
    }));
    expect(await subjectsForLevel(db(['SEA Mathematics'], classes), 'SEA')).toEqual([
      'SEA Mathematics',
      'SEA Science',
    ]);
  });

  it('gives the same spelling whatever order the rows arrive in', async () => {
    const names = ['Principles of Accounts (POA)', 'Principles of Accounts'];
    const forwards = await subjectsForLevel(db([...names], []), 'FORM_5');
    const backwards = await subjectsForLevel(db([...names].reverse(), []), 'FORM_5');
    expect(forwards).toEqual(backwards);
  });

  it('keeps brackets that name a different syllabus', async () => {
    const curriculum = [
      'Agricultural Science',
      'Agricultural Science (Double Award)',
      'Agricultural Science (Single Award)',
      'Environmental Science (Pilot)',
    ];
    expect(await subjectsForLevel(db([...curriculum], []), 'FORM_5')).toHaveLength(4);
  });
});

describe('subjectMatches', () => {
  it('finds a class however the level prefix, abbreviation or "&" is written', () => {
    expect(subjectMatches('Biology', ['CSEC Biology'])).toBe(true);
    expect(subjectMatches('CSEC Biology', ['Biology'])).toBe(true);
    expect(subjectMatches('POB', ['Principles of Business (POB)'])).toBe(true);
    expect(subjectMatches('Human & Social Biology', ['Human and Social Biology'])).toBe(true);
    expect(subjectMatches('EDPM', ['Electronic Document Preparation and Management'])).toBe(true);
  });

  it('keeps SEA subjects apart from secondary ones', () => {
    expect(subjectMatches('CSEC Mathematics', ['SEA Mathematics'])).toBe(false);
    expect(subjectKey('SEA Mathematics')).not.toBe(subjectKey('Mathematics'));
  });

  it('still tells different subjects apart', () => {
    expect(subjectMatches('English A', ['English B'])).toBe(false);
    expect(subjectMatches('Biology', ['Human and Social Biology'])).toBe(false);
  });
});
