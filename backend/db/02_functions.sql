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
