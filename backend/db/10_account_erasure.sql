-- ============================================================================
--  Radius - 10_account_erasure.sql
--
--  Adds gym.delete_my_account(): the user can erase themselves.
--
--  Why: there was no way to leave. Every other destructive action in this app
--  is available to the person who owns the data; this one was missing, and in
--  most of the world it is not optional.
--
--  READ THIS BEFORE RUNNING - this is the one file here that grants a privilege
--  the rest of the project deliberately does without.
--
--    * The function is SECURITY DEFINER. It runs as this file's owner (the
--      `postgres` role in the SQL Editor), which is what lets it delete the
--      auth.users row that everything else cascades from. `authenticated` has
--      no privilege on auth.users and does not gain any.
--    * It takes NO arguments. The only row it can touch is auth.uid()'s.
--      There is no id to pass and therefore none to forge.
--    * This is the alternative to putting a service-role key in the API. The
--      privilege is bounded to one operation instead of handed over wholesale.
--
--  HOW TO RUN
--    Paste this file into the Supabase SQL Editor and Run, THEN re-run
--    04_policies_and_grants.sql. (Or skip both and re-run 00_all_in_one.sql.)
--
--  SAFETY
--    Adds one function. Running this file deletes nothing -- it only makes the
--    deletion possible, and only for whoever is calling it about themselves.
--    Re-running changes nothing.
--
--  IF YOU DO NOT WANT THIS
--    Skip the file and drop 'delete_my_account' from the client_callable array
--    in 04_policies_and_grants.sql. The Settings screen degrades to an error
--    toast on that one button; nothing else notices.
-- ============================================================================

do $$
begin
  if to_regclass('gym.profiles') is null then
    raise exception 'gym.profiles does not exist. Run 01_schema.sql first.';
  end if;
  if to_regclass('gym.push_subscriptions') is null then
    raise exception 'gym.push_subscriptions does not exist. Run 05_push_reminders.sql first.';
  end if;
  if to_regclass('gym.pauses') is null then
    raise exception 'gym.pauses does not exist. Run 07_breaks_and_weekly_streak.sql first.';
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- delete_my_account : erase the caller, permanently.
--
-- DEFINER, and it has to be: every gym.* row hangs off auth.users by uuid with
-- ON DELETE CASCADE, and `authenticated` has no privilege on auth.users at all.
-- There is no service-role key in this project and this function is the reason
-- one is not needed -- the privilege is bounded to exactly this operation
-- instead of being handed to the API process wholesale.
--
-- It takes NO arguments. The row it deletes is auth.uid() and nothing else can
-- be named, so there is no parameter to tamper with. auth.uid() reads the
-- request's JWT claims, which SECURITY DEFINER does not alter -- a definer
-- function still sees the caller, not the owner.
--
-- The child deletes are spelled out even though the cascade would do them.
-- One transaction either erases everything or leaves the account untouched;
-- a half-erased account with orphaned push subscriptions still being sent to
-- is a worse outcome than a failed delete.
-- ----------------------------------------------------------------------------
create or replace function gym.delete_my_account()
returns jsonb
language plpgsql
security definer
set search_path = gym, pg_temp
as $$
declare
  me      uuid := auth.uid();
  erased  jsonb;
begin
  if me is null then
    raise exception 'Not signed in.' using errcode = '28000';
  end if;

  with
    a as (delete from gym.attendance         where user_id = me returning 1),
    p as (delete from gym.pauses             where user_id = me returning 1),
    s as (delete from gym.push_subscriptions where user_id = me returning 1),
    g as (delete from gym.gyms               where user_id = me returning 1),
    f as (delete from gym.profiles           where id      = me returning 1)
  select jsonb_build_object(
    'attendance',    (select count(*)::int from a),
    'pauses',        (select count(*)::int from p),
    'subscriptions', (select count(*)::int from s),
    'gyms',          (select count(*)::int from g),
    'profiles',      (select count(*)::int from f)
  ) into erased;

  delete from auth.users where id = me;

  return erased || jsonb_build_object('account', true);
end;
$$;

-- ----------------------------------------------------------------------------
-- Only `authenticated` may call it, and only about themselves.
-- ----------------------------------------------------------------------------
revoke all on function gym.delete_my_account() from public, anon, authenticated;
grant execute on function gym.delete_my_account() to authenticated;

notify pgrst, 'reload schema';

select 'delete_my_account exists' as what,
       (to_regprocedure('gym.delete_my_account()') is not null)::text as detail
union all
select 'is SECURITY DEFINER',
       (select p.prosecdef::text from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'gym' and p.proname = 'delete_my_account')
union all
select 'callable by anon (must be false)',
       has_function_privilege('anon', 'gym.delete_my_account()', 'execute')::text
union all
select 'NEXT STEP', 're-run 04_policies_and_grants.sql (or 00_all_in_one.sql)';
