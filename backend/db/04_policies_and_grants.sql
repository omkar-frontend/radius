-- ============================================================================
--  Radius - 04_policies_and_grants.sql
--
--  Paste this whole file into the Supabase SQL Editor and press Run.
--
--  It (re)applies every GRANT and every POLICY for the `gym` schema. Safe to
--  run as many times as you like, and safe to run even if 02_functions.sql has
--  not been applied yet -- the function grants are discovered dynamically
--  instead of being named, so a missing function can no longer abort the whole
--  script and roll your permissions back to nothing.
--
--  Fixes: 42501 / "permission denied for schema gym" / "permission denied for
--  table gyms" / rows silently coming back empty.
--
--  Prerequisite: 01_schema.sql (the schema and its three tables must exist).
--  Afterwards: Project Settings -> API -> Exposed schemas -> add `gym`.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. Fail early and clearly if the tables are not there yet.
-- ----------------------------------------------------------------------------
do $$
begin
  if to_regnamespace('gym') is null then
    raise exception 'Schema "gym" does not exist. Run 01_schema.sql first.';
  end if;
  if to_regclass('gym.profiles')   is null
  or to_regclass('gym.gyms')       is null
  or to_regclass('gym.attendance') is null
  or to_regclass('gym.pauses')     is null then
    raise exception 'The gym tables are missing. Run 01_schema.sql first.';
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 1. Start from zero, then open only what is needed.
--    Scoped to the `gym` schema, so nothing in public or in your other apps
--    (jobs_board, portfolio, ajinkyart, …) is touched.
-- ----------------------------------------------------------------------------
revoke all on all tables    in schema gym from anon, authenticated;
revoke all on all functions in schema gym from anon, authenticated;
revoke all on all sequences in schema gym from anon, authenticated;

-- USAGE on the schema is the outermost door. Without it every request fails
-- with "permission denied for schema gym", no matter what else is granted.
grant usage on schema gym to anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. Table privileges
-- ----------------------------------------------------------------------------

-- Your own profile card. No DELETE: that follows auth.users.
grant select, insert, update on gym.profiles to authenticated;

-- Your own places, fully owned.
grant select, insert, update, delete on gym.gyms to authenticated;

-- Your history: readable and deletable, but NOT insertable.
--
-- INSERT is withheld on purpose. Attendance rows are created only inside
-- gym.check_in(), which recomputes distance_meters from the gym's stored
-- centre. Without this, a client could POST "distance_meters: 0" from the sofa.
grant select, delete on gym.attendance to authenticated;

-- ...and only the two soft fields may be edited afterwards, so a note can be
-- added later without the distance or the date being rewritten.
grant update (note, mood) on gym.attendance to authenticated;

-- Declared time off. Nothing to forge -- a pause earns no credit, it only
-- stops the streak being judged -- so ordinary INSERT is fine here.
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

-- `anon` deliberately keeps schema USAGE and nothing else: PostgREST needs
-- USAGE to answer at all, but every route in this app requires a session.

-- ----------------------------------------------------------------------------
-- 3. Function privileges
--
--    Postgres grants EXECUTE to PUBLIC on every new function, so each one must
--    be revoked before the client-facing few are granted back.
--
--    Done as a loop over what actually exists rather than by naming each
--    function: naming them means one missing function raises, and because the
--    SQL Editor runs a script in a single transaction, that rolls back every
--    grant above it too.
-- ----------------------------------------------------------------------------
do $$
declare
  fn record;
  -- The only functions a signed-in client may call.
  client_callable text[] := array[
    'check_in',
    'nearby_gyms',
    'today_visits',
    'attendance_stats',
    'attendance_calendar',
    'place_stats',
    'attendance_year',
    'attendance_rhythm',
    'attendance_mood',
    'attendance_gaps',
    'delete_my_account',
    'user_local_date',
    'haversine_meters'
  ];
begin
  for fn in
    select p.oid::regprocedure as signature, p.proname
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'gym'
      and p.prokind = 'f'
  loop
    -- Closed by default: trigger helpers, tg_* and is_valid_timezone stay
    -- unreachable from the API.
    execute format('revoke all on function %s from public, anon, authenticated', fn.signature);

    if fn.proname = any (client_callable) then
      execute format('grant execute on function %s to authenticated', fn.signature);
      raise notice 'granted EXECUTE to authenticated on %', fn.signature;
    end if;
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- 4. Row Level Security
--
--    This half is not optional. GRANT decides which tables a role may touch;
--    POLICY decides which rows. Grants without RLS would let any signed-in
--    user read everybody's attendance.
--
--    RLS is enabled but NOT forced. FORCE would apply these policies to the
--    table owner as well, and the owner is exactly who gym.check_in() and the
--    sign-up trigger run as -- forcing it would lock them out of the rows they
--    exist to write.
--
--    auth.uid() is wrapped in a scalar subquery so the planner evaluates it
--    once per statement (an InitPlan) rather than once per row.
-- ----------------------------------------------------------------------------
alter table gym.profiles   enable row level security;
alter table gym.gyms       enable row level security;
alter table gym.attendance enable row level security;
alter table gym.pauses     enable row level security;

-- ---------- gym.profiles ---------------------------------------------------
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

-- ---------- gym.gyms -------------------------------------------------------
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
  -- WITH CHECK as well, so a row cannot be handed to another user.
  with check ( (select auth.uid()) = user_id );

drop policy if exists "gyms: delete own" on gym.gyms;
create policy "gyms: delete own"
  on gym.gyms for delete to authenticated
  using ( (select auth.uid()) = user_id );

-- ---------- gym.attendance -------------------------------------------------
drop policy if exists "attendance: read own" on gym.attendance;
create policy "attendance: read own"
  on gym.attendance for select to authenticated
  using ( (select auth.uid()) = user_id );

-- No INSERT policy, on purpose -- the counterpart to the withheld INSERT grant
-- in section 2. Even if someone later adds that grant, a direct insert still
-- has no policy to satisfy. gym.check_in() remains the only door.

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
-- 5. Anything added to this schema later starts closed too.
-- ----------------------------------------------------------------------------
alter default privileges in schema gym revoke all on tables    from anon, authenticated;
alter default privileges in schema gym revoke all on functions from anon, authenticated;

-- ----------------------------------------------------------------------------
-- 5b. Tell PostgREST to re-read the schema.
--
--     PostgREST answers from a cached picture of the database, so a function it
--     has not seen yet returns PGRST202 ("could not find the function ... in
--     the schema cache") even though it exists.
-- ----------------------------------------------------------------------------
notify pgrst, 'reload schema';

-- ============================================================================
--  6. Report - read this in the Results pane to confirm what landed.
-- ============================================================================
select
  'schema usage' as what,
  string_agg(nspname || ' -> ' || grantee, ', ') as detail
from (
  select n.nspname, r.rolname as grantee
  from pg_namespace n
  cross join (select rolname from pg_roles where rolname in ('anon','authenticated')) r
  where n.nspname = 'gym'
    and has_schema_privilege(r.rolname, n.nspname, 'USAGE')
) s

union all

select
  'table: ' || table_name,
  string_agg(distinct privilege_type, ', ' order by privilege_type)
from information_schema.role_table_grants
where table_schema = 'gym' and grantee = 'authenticated'
group by table_name

union all

select
  'column grants (attendance)',
  string_agg(column_name || ':' || privilege_type, ', ' order by column_name)
from information_schema.column_privileges
where table_schema = 'gym' and table_name = 'attendance'
  and grantee = 'authenticated' and privilege_type = 'UPDATE'

union all

select
  'executable functions',
  coalesce(string_agg(p.proname, ', ' order by p.proname), '(none - run 02_functions.sql)')
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'gym'
  and has_function_privilege('authenticated', p.oid, 'EXECUTE')

union all

select
  'policies on ' || tablename,
  string_agg(cmd, ', ' order by cmd)
from pg_policies
where schemaname = 'gym'
group by tablename

union all

select
  'RLS enabled',
  string_agg(c.relname, ', ' order by c.relname)
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'gym' and c.relrowsecurity

union all

select
  'anon can touch',
  coalesce(string_agg(distinct table_name, ', '), '(nothing - correct)')
from information_schema.role_table_grants
where table_schema = 'gym' and grantee = 'anon'

order by 1;
