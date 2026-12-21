-- 295: "Message teacher" from a class page, before joining (Messaging rebuild, commit 7)
--
-- Students could already open a conversation with any tutor (migration 292:
-- student <-> tutor is free). A parent could only reach a tutor who already
-- teaches one of their children. The class page now offers "Message teacher"
-- to a parent who is still deciding, so this adds ONE rule:
--
--   a parent may START a conversation with a tutor who has at least one
--   PUBLISHED, non-archived class.
--
-- Only the parent can start it this way (a tutor cannot cold-message parents
-- through this rule). The conversation is an ordinary parent<->tutor thread:
-- the child does not see it and it is not readable by anyone else.
-- Everything else in messaging_can_start is unchanged from migration 292.
--
-- Idempotent (CREATE OR REPLACE).

create or replace function public.tutor_has_published_class(p_tutor_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.groups g
     where g.tutor_id = p_tutor_id
       and g.status = 'PUBLISHED'
       and g.archived_at is null
  );
$$;

revoke all on function public.tutor_has_published_class(uuid) from public, anon;
grant execute on function public.tutor_has_published_class(uuid) to authenticated, service_role;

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

  -- parent <-> tutor of one of their children
  if v_from.role = 'parent' and v_to.role = 'tutor' and public.parent_connected_to_tutor(p_from, p_to) then
    return 'open';
  end if;
  if v_from.role = 'tutor' and v_to.role = 'parent' and public.parent_connected_to_tutor(p_to, p_from) then
    return 'open';
  end if;

  -- NEW (295): a parent may start a conversation with a tutor who has a
  -- published class ("Message teacher" on the class page, before joining).
  if v_from.role = 'parent' and v_to.role = 'tutor' and public.tutor_has_published_class(p_to) then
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
