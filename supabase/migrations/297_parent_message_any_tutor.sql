-- 297: a parent may start a conversation with ANY tutor
--
-- Owner decision, 30 Nov 2026: a parent can message any tutor, from a tutor
-- profile or a class page, to ask before a child is taught
-- (/api/parent/tutors `contacts`, MessageTutorButton). Migration 295 only let
-- a parent start a thread with a tutor who has a PUBLISHED class, so the
-- tutor-profile button would be refused by get_or_create_conversation for a
-- tutor with no published class.
--
-- The one change from 295: the parent -> tutor rule no longer needs a
-- published class. Still parent-initiated only (a tutor cannot cold-message a
-- parent), suspended accounts are still refused, and every other pair keeps
-- its 292 rule (student <-> student is still a request).
--
-- Idempotent (CREATE OR REPLACE). tutor_has_published_class is left in place.

create or replace function public.messaging_can_start(p_from uuid, p_to uuid)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_from public.profiles%rowtype;
  v_to   public.profiles%rowtype;
begin
  if p_from is null or p_to is null or p_from = p_to then
    return null;
  end if;
  select * into v_from from public.profiles where id = p_from;
  if not found then return null; end if;
  select * into v_to from public.profiles where id = p_to;
  if not found then return null; end if;
  if coalesce(v_from.is_suspended, false) or coalesce(v_to.is_suspended, false) then
    return null;
  end if;

  -- student <-> tutor
  if (v_from.role = 'student' and v_to.role = 'tutor') or (v_from.role = 'tutor' and v_to.role = 'student') then
    return 'open';
  end if;

  -- parent <-> own child
  if (v_from.role = 'parent' and exists (select 1 from public.parent_child_links where parent_id = p_from and child_id = p_to))
     or (v_to.role = 'parent' and exists (select 1 from public.parent_child_links where parent_id = p_to and child_id = p_from)) then
    return 'open';
  end if;

  -- parent -> any tutor (297, owner 30 Nov 2026). Parent-initiated only.
  if v_from.role = 'parent' and v_to.role = 'tutor' then
    return 'open';
  end if;

  -- tutor -> parent of one of their students
  if v_from.role = 'tutor' and v_to.role = 'parent' and public.parent_connected_to_tutor(p_to, p_from) then
    return 'open';
  end if;

  -- student <-> student: a request
  if v_from.role = 'student' and v_to.role = 'student' then
    return 'request';
  end if;

  return null;
end;
$$;

revoke all on function public.messaging_can_start(uuid, uuid) from public, anon;
grant execute on function public.messaging_can_start(uuid, uuid) to authenticated, service_role;
