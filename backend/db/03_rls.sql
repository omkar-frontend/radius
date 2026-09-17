-- ============================================================================
--  Radius — 03_rls.sql   (schema: gym)
--  Privileges (GRANT) + Row Level Security (POLICY).
--
--  Two independent gates, both of which must pass:
--    GRANT  -> "may this role touch this table / column at all?"
--    POLICY -> "which rows, out of the ones it may touch?"
--
--  Because everything lives in its own schema, the blanket REVOKEs below are
--  safely scoped to this app and cannot disturb anything in `public`.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. Start from zero. Nothing is reachable unless granted again below.
-- ----------------------------------------------------------------------------
revoke all on all tables    in schema gym from anon, authenticated;
revoke all on all functions in schema gym from anon, authenticated;
revoke all on all sequences in schema gym from anon, authenticated;
revoke all on schema gym from anon, authenticated;

-- USAGE on the schema is the outermost door. Without it, PostgREST cannot see
-- the tables at all -- and neither can a correct GRANT further in.
grant usage on schema gym to anon, authenticated;

-- ----------------------------------------------------------------------------
-- 1. Table grants
-- ----------------------------------------------------------------------------

-- profiles: read and edit your own card. No DELETE -- that follows auth.users.
grant select, insert, update on gym.profiles to authenticated;

-- gyms: full ownership.
grant select, insert, update, delete on gym.gyms to authenticated;

-- attendance: you may READ and DELETE your history, and amend the soft fields.
-- INSERT is deliberately NOT granted. Rows are born only inside gym.check_in(),
-- which recomputes distance_meters itself. This is what stops a client from
-- POSTing "distance_meters: 0" from their sofa.
grant select, delete      on gym.attendance to authenticated;
grant update (note, mood) on gym.attendance to authenticated;

-- pauses: fully owned. Unlike attendance there is nothing to forge here --
-- a pause claims no location and earns no credit, it only stops the streak
-- being judged -- so ordinary INSERT is fine.
grant select, insert, update, delete on gym.pauses to authenticated;

-- Push subscriptions -- guarded, because the table is born later, in
-- 05_push_reminders.sql, which runs after this file on a fresh install.
--
-- It has to be re-granted here all the same: the blanket revoke at the top of
-- this file strips it, and the README tells you to re-run this file after every
-- later migration. Without this block, following those instructions silently
-- breaks reminders -- the browser's subscribe POST fails with 42501, no device
-- row survives, and due_reminders() is left with nobody to push to. The sender
-- keeps working throughout, because it reaches the table only through
-- SECURITY DEFINER functions, so nothing looks broken from that end.
do $$
begin
  if to_regclass('gym.push_subscriptions') is not null then
    execute 'grant select, insert, update, delete on gym.push_subscriptions to authenticated';
  end if;
end $$;

-- `anon` keeps USAGE on the schema (PostgREST needs it to answer at all) but
-- has no privilege on any table. Every route in this app requires a session.

-- ----------------------------------------------------------------------------
-- 2. Function privileges
--
--    Postgres grants EXECUTE to PUBLIC on every new function, so each must be
--    revoked before the client-facing few are granted back.
--
--    Discovered by looping over what exists rather than by naming each
--    function. Naming them means a single missing function raises -- and since
--    the Supabase SQL Editor runs a script in one transaction, that rolls back
--    every grant above it too, leaving the API with no permissions at all.
-- ----------------------------------------------------------------------------
do $do$
declare
  fn record;
  -- The only functions a signed-in client may call. Everything else in the
  -- schema (tg_* triggers, is_valid_timezone) stays unreachable from the API.
  client_callable text[] := array[
    'check_in',
    'nearby_gyms',
    'today_visits',
    'attendance_stats',
    'attendance_calendar',
    'user_local_date',
    'haversine_meters'
  ];
begin
  for fn in
    select p.oid::regprocedure as signature, p.proname
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'gym' and p.prokind = 'f'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn.signature);
    if fn.proname = any (client_callable) then
      execute format('grant execute on function %s to authenticated', fn.signature);
    end if;
  end loop;
end
$do$;

-- ----------------------------------------------------------------------------
-- 3. Row Level Security
--
--    auth.uid() comes from the JWT the client sent, so these policies work
--    identically whether the token was minted for the browser or relayed by
--    our API. That is what makes "auth is Supabase's job" actually hold.
--
--    auth.uid() is wrapped in a scalar subquery so the planner evaluates it
--    once per statement (as an InitPlan) rather than once per row.
--
--    RLS is enabled but deliberately NOT forced. FORCE would also apply the
--    policies to the table owner, and the owner is exactly who gym.check_in()
--    and the sign-up trigger run as -- forcing it would lock them out of the
--    rows they exist to write.
-- ----------------------------------------------------------------------------
alter table gym.profiles   enable row level security;
alter table gym.gyms       enable row level security;
alter table gym.attendance enable row level security;
alter table gym.pauses     enable row level security;

-- ---------- profiles -------------------------------------------------------
drop policy if exists "profiles: read own" on gym.profiles;
create policy "profiles: read own"
  on gym.profiles for select to authenticated
  using ( (select auth.uid()) = id );

drop policy if exists "profiles: insert own" on gym.profiles;
create policy "profiles: insert own"
  on gym.profiles for insert to authenticated
  with check ( (select auth.uid()) = id );

drop policy if exists "profiles: update own" on gym.profiles;
create policy "profiles: update own"
  on gym.profiles for update to authenticated
  using      ( (select auth.uid()) = id )
  with check ( (select auth.uid()) = id );

-- ---------- gyms -----------------------------------------------------------
drop policy if exists "gyms: read own" on gym.gyms;
create policy "gyms: read own"
  on gym.gyms for select to authenticated
  using ( (select auth.uid()) = user_id );

drop policy if exists "gyms: insert own" on gym.gyms;
create policy "gyms: insert own"
  on gym.gyms for insert to authenticated
  with check ( (select auth.uid()) = user_id );

drop policy if exists "gyms: update own" on gym.gyms;
create policy "gyms: update own"
  on gym.gyms for update to authenticated
  using      ( (select auth.uid()) = user_id )
  with check ( (select auth.uid()) = user_id );   -- and can't hand it to someone else

drop policy if exists "gyms: delete own" on gym.gyms;
create policy "gyms: delete own"
  on gym.gyms for delete to authenticated
  using ( (select auth.uid()) = user_id );

-- ---------- attendance -----------------------------------------------------
drop policy if exists "attendance: read own" on gym.attendance;
create policy "attendance: read own"
  on gym.attendance for select to authenticated
  using ( (select auth.uid()) = user_id );

-- No INSERT policy, on purpose. Even if someone later adds the missing grant,
-- a direct insert still has no policy to satisfy. check_in() is the only door.

drop policy if exists "attendance: amend own" on gym.attendance;
create policy "attendance: amend own"
  on gym.attendance for update to authenticated
  using      ( (select auth.uid()) = user_id )
  with check ( (select auth.uid()) = user_id );

drop policy if exists "attendance: delete own" on gym.attendance;
create policy "attendance: delete own"
  on gym.attendance for delete to authenticated
  using ( (select auth.uid()) = user_id );


-- ---------- pauses ---------------------------------------------------------
-- Declared time off, fully owned by you: you may add, edit, and delete.
drop policy if exists "pauses: read own" on gym.pauses;
create policy "pauses: read own"
  on gym.pauses for select to authenticated
  using ( (select auth.uid()) = user_id );

drop policy if exists "pauses: insert own" on gym.pauses;
create policy "pauses: insert own"
  on gym.pauses for insert to authenticated
  with check ( (select auth.uid()) = user_id );

drop policy if exists "pauses: update own" on gym.pauses;
create policy "pauses: update own"
  on gym.pauses for update to authenticated
  using      ( (select auth.uid()) = user_id )
  with check ( (select auth.uid()) = user_id );

drop policy if exists "pauses: delete own" on gym.pauses;
create policy "pauses: delete own"
  on gym.pauses for delete to authenticated
  using ( (select auth.uid()) = user_id );

-- ----------------------------------------------------------------------------
-- 4. Anything added to this schema later starts closed too.
-- ----------------------------------------------------------------------------
alter default privileges in schema gym revoke all on tables    from anon, authenticated;
alter default privileges in schema gym revoke all on functions from anon, authenticated;

-- ----------------------------------------------------------------------------
-- 5. ONE MANUAL STEP, and nothing works without it:
--
--    Supabase Dashboard -> Project Settings -> API -> "Exposed schemas"
--    add   gym
--
--    PostgREST only serves schemas on that list. Until `gym` is on it, every
--    query returns PGRST106 ("schema must be one of the following: public").
-- ----------------------------------------------------------------------------

-- ----------------------------------------------------------------------------
-- 6. Tell PostgREST to re-read the schema.
--
--    PostgREST answers from a cached picture of the database. A function it has
--    not seen yet comes back as PGRST202 ("could not find the function ... in
--    the schema cache") even though it exists. Supabase usually reloads on its
--    own after DDL; this makes it immediate and certain.
-- ----------------------------------------------------------------------------
notify pgrst, 'reload schema';
