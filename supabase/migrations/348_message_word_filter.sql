-- 348_message_word_filter.sql
-- Word filter on private messages and booking messages.
--
-- Messages are sent straight from the browser, so the check lives in the database.
-- It mirrors lib/moderation/contentFilter.ts (class posts): change the two together.
-- tests/safety/messageWordFilter.test.ts fails if the word lists differ.

CREATE OR REPLACE FUNCTION public.has_blocked_language(p_text text)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  blocked constant text[] := ARRAY[
    'fuck', 'fucks', 'fucked', 'fucker', 'fuckers', 'fucking', 'motherfucker', 'motherfuckers', 'motherfucking',
    'shit', 'shits', 'shitty', 'bullshit',
    'bitch', 'bitches', 'cunt', 'cunts', 'asshole', 'assholes', 'whore', 'whores', 'slut', 'sluts',
    'nigger', 'niggers', 'nigga', 'niggas', 'faggot', 'faggots', 'retard', 'retards',
    'porn', 'porno', 'blowjob', 'handjob',
    'bullerman', 'bullaman'
  ];
  plain text;
  readings text[];
BEGIN
  plain := lower(regexp_replace(
    normalize(coalesce(p_text, ''), NFKD), '[\u0300-\u036f\u200b-\u200d]', '', 'g'));

  -- A run of symbols between two letters is read as the letters it looks like
  -- (sh!t) and as a hidden "u" (f@ck). Prices and numbers are left alone.
  SELECT ARRAY[
           coalesce(string_agg(CASE WHEN swap THEN translate(part, '@$!*', 'asiu') ELSE part END, '' ORDER BY n), ''),
           coalesce(string_agg(CASE WHEN swap THEN repeat('u', length(part)) ELSE part END, '' ORDER BY n), '')
         ]
    INTO readings
    FROM (
      SELECT n, part,
             part ~ '^[@$!*]'
             AND coalesce(lag(part) OVER (ORDER BY n) ~ '[a-z]$', false)
             AND coalesce(lead(part) OVER (ORDER BY n) ~ '^[a-z]', false) AS swap
        FROM (
          SELECT m[1] AS part, n
            FROM regexp_matches(plain, '[@$!*]+|[^@$!*]+', 'g') WITH ORDINALITY AS r(m, n)
        ) AS parts
    ) AS marked;

  RETURN EXISTS (
    SELECT 1
      FROM unnest(readings) AS t(reading)
     WHERE reading ~ '(^|[^a-z0-9_])(kill\s+yourself|kys|send\s+(me\s+)?nudes)($|[^a-z0-9_])'
        OR regexp_split_to_array(reading, '[^a-z0-9_]+') && blocked
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.reject_blocked_language()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  -- One function for both tables: a column a table lacks reads as null.
  written jsonb := to_jsonb(NEW);
BEGIN
  IF public.has_blocked_language(concat_ws(' ',
       written->>'title', written->>'content', written->>'body', written->>'attachment_name')) THEN
    RAISE EXCEPTION 'This has language that is not allowed on iTutor. Please change it and try again.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS messages_word_filter ON public.messages;
CREATE TRIGGER messages_word_filter
  BEFORE INSERT OR UPDATE OF content, title, attachment_name ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.reject_blocked_language();

DROP TRIGGER IF EXISTS booking_messages_word_filter ON public.booking_messages;
CREATE TRIGGER booking_messages_word_filter
  BEFORE INSERT OR UPDATE OF body ON public.booking_messages
  FOR EACH ROW EXECUTE FUNCTION public.reject_blocked_language();
