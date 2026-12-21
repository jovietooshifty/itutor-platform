-- 305: names are at most 100 characters (break-ui finding #11).
--
-- The forms already cap class names and people's names at 100
-- (lib/utils/nameLimits.ts), and the class create/rename routes reject longer
-- ones. These constraints hold the database to the same limit, so a name that
-- arrives some other way (a direct client update, an import, the API) cannot
-- be longer either.
--
-- The constraints are VALIDATED on purpose. If any existing row is already
-- longer than 100, this migration fails with the constraint's name and changes
-- nothing; shorten that row first. A NOT VALID constraint would instead make
-- every later update to that row fail, which is worse.
--
-- char_length counts characters, not bytes, so accented names are not penalised.

alter table public.groups
  add constraint groups_name_length check (char_length(name) <= 100);

alter table public.profiles
  add constraint profiles_full_name_length check (full_name is null or char_length(full_name) <= 100);

alter table public.profiles
  add constraint profiles_display_name_length check (display_name is null or char_length(display_name) <= 100);
