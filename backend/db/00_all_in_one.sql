-- ============================================================================
--  GymTrack — 00_all_in_one.sql
--
--  Everything, in the right order, in one paste. Generated from
--  01_schema.sql + 02_functions.sql + 03_rls.sql -- edit those, not this.
--
--  HOW TO RUN
--    1. Supabase Dashboard -> SQL Editor -> New query
--    2. Paste this whole file, press Run
--    3. Dashboard -> Project Settings -> API -> Exposed schemas -> add `gym`
--       (a dashboard setting, not SQL -- skip it and every query returns
--        PGRST106 "Invalid schema: gym")
--
--  Safe to run more than once: every statement is create-if-not-exists,
--  create-or-replace, drop-then-create, or on-conflict-do-nothing.
--
--  Because it is one file it also cannot half-apply: the SQL Editor runs a
--  script in a single transaction, so you either get all of this or none of it.
--  Running 01/02/03 separately is what lets the pieces get out of step.
-- ============================================================================


-- ####################################################################
-- ##  01_schema.sql
-- ####################################################################

-- ============================================================================
--  GymTrack — 01_schema.sql
--  Everything lives in the `gym` schema. `auth` stays Supabase's.
--  Run order: 01_schema.sql → 02_functions.sql → 03_rls.sql
--
--  Identity is Supabase Auth and nothing else. There is no users table and no
--  password column here -- auth.users is the single source of truth, and every
--  table below hangs off it by uuid.
-- ============================================================================

create schema if not exists gym;

-- ----------------------------------------------------------------------------
-- gym.profiles : app-level data for an auth.users row (1:1)
--
-- Created automatically by the trigger at the bottom of this file, so a user
-- that signs up straight from the browser still gets a profile.
-- ----------------------------------------------------------------------------
create table if not exists gym.profiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  display_name  text        not null default 'Friend'
                            check (char_length(display_name) between 1 and 60),
  avatar_emoji  text        not null default '🌿'
                            check (char_length(avatar_emoji) <= 8),
  -- Length only here; validity is enforced by the trigger below, because a
  -- CHECK cannot consult the tz database (pg_timezone_names is not immutable).
  timezone      text        not null default 'UTC'
                            check (char_length(timezone) between 1 and 64),
  weekly_goal   smallint    not null default 5
                            check (weekly_goal between 1 and 7),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

comment on table  gym.profiles is 'App-level profile, 1:1 with auth.users. Auth itself stays in Supabase.';
comment on column gym.profiles.timezone is
  'IANA tz name. Decides which calendar day a check-in belongs to.';

-- ----------------------------------------------------------------------------
-- gym.gyms : the geo-fenced places a user can check in at
-- ----------------------------------------------------------------------------
create table if not exists gym.gyms (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid        not null references auth.users (id) on delete cascade,
  name           text        not null
                             check (char_length(btrim(name)) between 1 and 80),
  address        text        check (char_length(address) <= 300),
  latitude       double precision not null check (latitude  between  -90 and  90),
  longitude      double precision not null check (longitude between -180 and 180),
  -- How close you must be for a check-in to count. Defaults to 2 m as asked;
  -- see the README on why 15-30 m is kinder to real phone GPS.
  radius_meters  integer     not null default 2
                             check (radius_meters between 1 and 5000),
  accent         text        not null default 'peach'
                             check (accent in ('peach','sage','lavender','sky','butter','blush')),
  is_active      boolean     not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  -- Exact-match uniqueness per owner ("Gym" and "gym" are both allowed).
  constraint gyms_unique_name_per_user unique (user_id, name)
);

comment on table gym.gyms is 'User-owned geofences. A check-in must land inside radius_meters.';

create index if not exists gyms_user_id_idx     on gym.gyms (user_id);
create index if not exists gyms_user_active_idx on gym.gyms (user_id) where is_active;

-- ----------------------------------------------------------------------------
-- gym.attendance : one row per user per calendar day
-- ----------------------------------------------------------------------------
create table if not exists gym.attendance (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid        not null references auth.users (id) on delete cascade,
  gym_id           uuid        not null references gym.gyms   (id) on delete cascade,
  attendance_date  date        not null,
  checked_in_at    timestamptz not null default now(),
  latitude         double precision not null check (latitude  between  -90 and  90),
  longitude        double precision not null check (longitude between -180 and 180),
  accuracy_meters  double precision check (accuracy_meters >= 0),
  distance_meters  double precision not null check (distance_meters >= 0),
  note             text        check (char_length(note) <= 280),
  mood             text        check (mood in ('great','good','okay','tired')),
  created_at       timestamptz not null default now(),
  -- The rule: one attendance mark per person per day.
  constraint attendance_one_per_day unique (user_id, attendance_date)
);

comment on table  gym.attendance is 'One check-in per user per calendar day (their local time).';
comment on column gym.attendance.distance_meters is
  'Server-computed distance from the gym centre at the moment of check-in.';

create index if not exists attendance_user_date_idx
  on gym.attendance (user_id, attendance_date desc);
create index if not exists attendance_gym_idx on gym.attendance (gym_id);

-- ----------------------------------------------------------------------------
-- updated_at maintenance
-- ----------------------------------------------------------------------------
create or replace function gym.tg_set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists set_updated_at on gym.profiles;
create trigger set_updated_at before update on gym.profiles
  for each row execute function gym.tg_set_updated_at();

drop trigger if exists set_updated_at on gym.gyms;
create trigger set_updated_at before update on gym.gyms
  for each row execute function gym.tg_set_updated_at();

-- ----------------------------------------------------------------------------
-- Time zone validation
--
-- This matters more than it looks. gym.user_local_date() does
-- `now() at time zone <profiles.timezone>`, and Postgres RAISES on an unknown
-- zone -- so a junk value here does not degrade gracefully, it makes check_in()
-- throw and locks that person out of marking attendance entirely.
-- A length check alone would let 'Not/AZone' straight through.
-- ----------------------------------------------------------------------------
create or replace function gym.is_valid_timezone(p_tz text)
returns boolean
language plpgsql
stable
as $$
begin
  if p_tz is null then return false; end if;
  perform now() at time zone p_tz;
  return true;
exception when others then
  return false;
end;
$$;

-- The check is inlined rather than calling gym.is_valid_timezone(), because a
-- trigger function runs as the INVOKING role -- here `authenticated`, which
-- deliberately has no EXECUTE on that helper. Calling it would make every
-- profile insert and update fail with 42501. `now()` and `at time zone` are
-- pg_catalog built-ins, so this needs no privilege at all and the helper stays
-- unreachable from the API.
create or replace function gym.tg_validate_timezone()
returns trigger
language plpgsql
as $$
begin
  begin
    perform now() at time zone new.timezone;
  exception when others then
    raise exception 'not a valid IANA time zone: %', new.timezone
      using errcode = '22023',
            hint = 'Try something like Asia/Kolkata, Europe/London or UTC.';
  end;
  return new;
end;
$$;

drop trigger if exists validate_timezone on gym.profiles;
create trigger validate_timezone
  before insert or update of timezone on gym.profiles
  for each row execute function gym.tg_validate_timezone();

-- ----------------------------------------------------------------------------
-- Mint a profile the moment Supabase Auth creates a user.
--
-- This is what lets the browser call supabase.auth.signUp() directly: nothing
-- in our API has to run for the profile to exist. display_name and timezone
-- come from the `options.data` passed to signUp.
-- ----------------------------------------------------------------------------
create or replace function gym.tg_handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = gym, pg_temp
as $$
begin
  insert into gym.profiles (id, display_name, timezone)
  values (
    new.id,
    coalesce(nullif(btrim(new.raw_user_meta_data ->> 'display_name'), ''),
             split_part(new.email, '@', 1),
             'Friend'),
    -- user_metadata is client-writable, so treat it as untrusted input:
    -- fall back to UTC rather than letting a bad value fail the whole signup.
    case
      when gym.is_valid_timezone(nullif(btrim(new.raw_user_meta_data ->> 'timezone'), ''))
        then btrim(new.raw_user_meta_data ->> 'timezone')
      else 'UTC'
    end
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function gym.tg_handle_new_user();

-- ----------------------------------------------------------------------------
-- Backfill.
--
-- The trigger above only fires on INSERT, so anyone already in auth.users when
-- you run this -- and on a Supabase project shared with other apps that is
-- probably you -- would otherwise have no profile at all. Missing profile means
-- gym.user_local_date() silently falls back to UTC and PATCH /api/profile
-- updates zero rows.
--
-- Idempotent: re-running touches nothing.
-- ----------------------------------------------------------------------------
insert into gym.profiles (id, display_name, timezone)
select
  u.id,
  coalesce(nullif(btrim(u.raw_user_meta_data ->> 'display_name'), ''),
           nullif(split_part(coalesce(u.email, ''), '@', 1), ''),
           'Friend'),
  case
    when gym.is_valid_timezone(nullif(btrim(u.raw_user_meta_data ->> 'timezone'), ''))
      then btrim(u.raw_user_meta_data ->> 'timezone')
    else 'UTC'
  end
from auth.users u
on conflict (id) do nothing;

-- ####################################################################
-- ##  02_functions.sql
-- ####################################################################

-- ============================================================================
--  GymTrack — 02_functions.sql   (schema: gym)
--
--  Design note: attendance rows are ONLY ever written by gym.check_in(),
--  which is SECURITY DEFINER. `authenticated` has no INSERT grant and no
--  INSERT policy on the table (see 03_rls.sql), so a client cannot forge
--  distance_meters or back-date a visit -- the distance is always recomputed
--  here from the gym's stored centre.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Great-circle distance in metres, on the mean-Earth sphere.
--
-- No SET search_path clause on purpose: it only touches pg_catalog built-ins
-- (which always resolve first), and leaving the clause off lets the planner
-- inline the function into the surrounding query.
-- Dependency-free by choice -- no PostGIS or earthdistance to enable.
-- ----------------------------------------------------------------------------
create or replace function gym.haversine_meters(
  lat1 double precision, lon1 double precision,
  lat2 double precision, lon2 double precision
)
returns double precision
language sql
immutable
parallel safe
returns null on null input
as $$
  select 2 * 6371008.8 * asin(least(1.0, sqrt(
      power(sin(radians(lat2 - lat1) / 2), 2)
    + cos(radians(lat1)) * cos(radians(lat2))
    * power(sin(radians(lon2 - lon1) / 2), 2)
  )));
$$;

-- ----------------------------------------------------------------------------
-- The caller's "today", in their own timezone.
--
-- Takes no argument on purpose: it always means *you*. SECURITY DEFINER so it
-- can read gym.profiles even from inside another definer function, without
-- ever exposing anyone else's timezone.
--
-- Written in plpgsql rather than sql so it can swallow a bad-timezone raise.
-- ----------------------------------------------------------------------------
create or replace function gym.user_local_date()
returns date
language plpgsql
stable
security definer
set search_path = gym, pg_temp
as $$
declare
  v_tz text;
begin
  select p.timezone into v_tz from gym.profiles p where p.id = auth.uid();
  return (now() at time zone coalesce(v_tz, 'UTC'))::date;
exception when others then
  -- Belt and braces. gym.profiles has a trigger that rejects invalid zones, so
  -- this should be unreachable -- but a bad value must never be able to lock
  -- someone out of checking in, which is what an uncaught raise here would do.
  return (now() at time zone 'UTC')::date;
end;
$$;

-- ----------------------------------------------------------------------------
-- nearby_gyms : every active gym of the caller, with live distance.
-- SECURITY INVOKER, so the "gyms: read own" policy does the filtering.
-- ----------------------------------------------------------------------------
create or replace function gym.nearby_gyms(
  p_lat double precision,
  p_lon double precision
)
returns table (
  id              uuid,
  name            text,
  address         text,
  latitude        double precision,
  longitude       double precision,
  radius_meters   integer,
  accent          text,
  distance_meters double precision,
  in_range        boolean
)
language sql
stable
security invoker
set search_path = gym, pg_temp
as $$
  select g.id, g.name, g.address, g.latitude, g.longitude, g.radius_meters, g.accent,
         round(gym.haversine_meters(p_lat, p_lon, g.latitude, g.longitude)::numeric, 2)::double precision,
         gym.haversine_meters(p_lat, p_lon, g.latitude, g.longitude) <= g.radius_meters
  from gym.gyms g
  where g.is_active
  order by gym.haversine_meters(p_lat, p_lon, g.latitude, g.longitude) asc;
$$;

-- ----------------------------------------------------------------------------
-- check_in : the heart of the app.
--
--   * picks the caller's nearest active gym (or a named one via p_gym_id)
--   * recomputes the distance server-side
--   * writes at most one row per local calendar day
--
-- Returns jsonb { status, ... } where status is one of
--   'checked_in' | 'already_checked_in' | 'too_far' | 'no_gyms'
-- Ordinary outcomes are values, not exceptions -- only genuine faults raise.
-- ----------------------------------------------------------------------------
create or replace function gym.check_in(
  p_lat      double precision,
  p_lon      double precision,
  p_accuracy double precision default null,
  p_gym_id   uuid             default null,
  p_note     text             default null,
  p_mood     text             default null
)
returns jsonb
language plpgsql
security definer
set search_path = gym, pg_temp
as $$
declare
  v_user     uuid := auth.uid();
  v_today    date;
  v_gym      record;
  v_dist     double precision;
  v_row      gym.attendance%rowtype;
  v_existing record;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if p_lat is null or p_lon is null
     or p_lat not between -90 and 90 or p_lon not between -180 and 180 then
    raise exception 'invalid coordinates' using errcode = '22023';
  end if;

  v_today := gym.user_local_date();

  -- Already marked present today? Say so calmly, don't error.
  select a.attendance_date, a.checked_in_at, a.gym_id, a.distance_meters, g.name as gym_name
    into v_existing
  from gym.attendance a
  join gym.gyms g on g.id = a.gym_id
  where a.user_id = v_user and a.attendance_date = v_today;

  if found then
    return jsonb_build_object(
      'status',          'already_checked_in',
      'attendance_date', v_existing.attendance_date,
      'checked_in_at',   v_existing.checked_in_at,
      'gym_id',          v_existing.gym_id,
      'gym_name',        v_existing.gym_name,
      'distance_meters', v_existing.distance_meters
    );
  end if;

  -- Nearest candidate gym owned by this user.
  select g.id, g.name, g.radius_meters,
         gym.haversine_meters(p_lat, p_lon, g.latitude, g.longitude) as dist
    into v_gym
  from gym.gyms g
  where g.user_id = v_user
    and g.is_active
    and (p_gym_id is null or g.id = p_gym_id)
  order by dist asc
  limit 1;

  if not found then
    return jsonb_build_object(
      'status',  'no_gyms',
      'message', 'Add a gym location first.'
    );
  end if;

  v_dist := v_gym.dist;

  if v_dist > v_gym.radius_meters then
    return jsonb_build_object(
      'status',          'too_far',
      'gym_id',          v_gym.id,
      'gym_name',        v_gym.name,
      'distance_meters', round(v_dist::numeric, 2),
      'radius_meters',   v_gym.radius_meters
    );
  end if;

  insert into gym.attendance (
    user_id, gym_id, attendance_date, latitude, longitude,
    accuracy_meters, distance_meters, note, mood
  )
  values (
    v_user, v_gym.id, v_today, p_lat, p_lon,
    p_accuracy, v_dist, nullif(btrim(p_note), ''), p_mood
  )
  on conflict (user_id, attendance_date) do nothing
  returning * into v_row;

  if v_row.id is null then           -- lost a race with a concurrent check-in
    return jsonb_build_object('status', 'already_checked_in', 'attendance_date', v_today);
  end if;

  return jsonb_build_object(
    'status',          'checked_in',
    'id',              v_row.id,
    'attendance_date', v_row.attendance_date,
    'checked_in_at',   v_row.checked_in_at,
    'gym_id',          v_gym.id,
    'gym_name',        v_gym.name,
    'distance_meters', round(v_dist::numeric, 2),
    'radius_meters',   v_gym.radius_meters
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- attendance_stats : streaks and totals for the dashboard.
-- Gaps-and-islands: consecutive dates share the value (date - row_number).
-- ----------------------------------------------------------------------------
create or replace function gym.attendance_stats()
returns jsonb
language sql
stable
security invoker
set search_path = gym, pg_temp
as $$
  with today as (
    select gym.user_local_date() as d
  ),
  days as (
    -- RLS already restricts this to the caller's own rows.
    select a.attendance_date as d from gym.attendance a
  ),
  islands as (
    select d, d - (row_number() over (order by d))::int as grp from days
  ),
  runs as (
    select grp, count(*)::int as len, max(d) as ended
    from islands group by grp
  )
  select jsonb_build_object(
    'total_days', (select count(*)::int from days),

    -- A streak stays "current" through today; yesterday still counts, because
    -- you have not missed a day until today is over.
    'current_streak', coalesce((
      select r.len from runs r
      where r.ended in ((select d from today), (select d from today) - 1)
      order by r.ended desc
      limit 1
    ), 0),

    'longest_streak', coalesce((select max(len) from runs), 0),

    'this_month', (select count(*)::int from days
                   where date_trunc('month', d) = date_trunc('month', (select d from today))),

    'this_week', (select count(*)::int from days
                  where d >  (select d from today) - extract(isodow from (select d from today))::int
                    and d <= (select d from today)),

    'last_visit', (select max(d) from days),

    'checked_in_today', exists (select 1 from days where d = (select d from today))
  );
$$;

-- ----------------------------------------------------------------------------
-- attendance_calendar : the days lit up in one month, for the dot grid.
-- ----------------------------------------------------------------------------
create or replace function gym.attendance_calendar(
  p_year  int,
  p_month int
)
returns table (
  attendance_date date,
  gym_id          uuid,
  gym_name        text,
  accent          text,
  checked_in_at   timestamptz,
  mood            text,
  note            text
)
language sql
stable
security invoker
set search_path = gym, pg_temp
as $$
  select a.attendance_date, a.gym_id, g.name, g.accent, a.checked_in_at, a.mood, a.note
  from gym.attendance a
  join gym.gyms g on g.id = a.gym_id
  where a.attendance_date >= make_date(p_year, p_month, 1)
    and a.attendance_date <  (make_date(p_year, p_month, 1) + interval '1 month')::date
  order by a.attendance_date;
$$;

-- ####################################################################
-- ##  03_rls.sql
-- ####################################################################

-- ============================================================================
--  GymTrack — 03_rls.sql   (schema: gym)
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
