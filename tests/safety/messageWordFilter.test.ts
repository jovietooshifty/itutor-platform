import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BLOCKED_TEXT_MESSAGE, BLOCKED_WORDS } from '@/lib/moderation/contentFilter';

// Class posts are filtered in TypeScript, messages in the database (migration 348).
const sql = readFileSync(join(process.cwd(), 'supabase/migrations/348_message_word_filter.sql'), 'utf8');

describe('message word filter in the database', () => {
  it('blocks the same words as class posts', () => {
    const list = /blocked constant text\[\] := ARRAY\[([\s\S]*?)\];/.exec(sql)?.[1] ?? '';
    const words = Array.from(list.matchAll(/'([a-z]+)'/g), (m) => m[1]);
    expect(words.sort()).toEqual(Array.from(BLOCKED_WORDS).sort());
  });

  it('refuses with the same words', () => {
    expect(sql).toContain(`RAISE EXCEPTION '${BLOCKED_TEXT_MESSAGE}'`);
  });
});
