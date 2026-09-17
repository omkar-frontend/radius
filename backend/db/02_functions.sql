-- ============================================================================
--  Radius - 02_functions.sql   (schema: gym)
--
--  Design note: attendance rows are ONLY ever written by gym.check_in(),
--  which is SECURITY DEFINER. `authenticated` has no INSERT grant and no
--  INSERT policy on the table (see 03_rls.sql), so a client cannot forge
--  distance_meters or back-date a visit -- the distance is always recomputed
--  here from the gym's stored centre.
--
--  Since the one-per-place-per-day change, a "day" is a set of visits rather
--  than a single row. Two ideas now have to be kept apart everywhere below:
--
--    a VISIT  -- one (user, place, date) row. The gym at 7am is one, the
--                badminton court at 9pm is another.
--    a DAY    -- a date with at least one visit. Streaks are counted in days,
--                so a two-place Tuesday is still one day of streak.
--
--  Two functions below are DROPped and recreated rather than replaced, because
--  their return columns changed. A dropped function takes its GRANTs with it,
--  so this file must always be followed by 03_rls.sql (or 04_policies_and_
--  grants.sql) -- run alone it leaves nearby_gyms and attendance_calendar
--  unreachable from the API with a 42501. Running 00_all_in_one.sql does both.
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
-- SECURITY INVOKER, so the "gyms: read own" policy does the filtering -- and
-- the same policy on gym.attendance keeps marked_today to the caller's rows.
--
-- marked_today is what lets the UI show "gym ✓ · badminton still to go"
-- without a second round trip.
--
-- DROP first, not CREATE OR REPLACE: the marked_today column changes the
-- function's return type, and Postgres refuses to replace a set-returning
-- function whose OUT columns moved (42P13).
-- ----------------------------------------------------------------------------
drop function if exists gym.nearby_gyms(double precision, double precision);

create function gym.nearby_gyms(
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
  in_range        boolean,
  marked_today    boolean
)
language sql
stable
security invoker
set search_path = gym, pg_temp
as $$
  select g.id, g.name, g.address, g.latitude, g.longitude, g.radius_meters, g.accent,
         round(gym.haversine_meters(p_lat, p_lon, g.latitude, g.longitude)::numeric, 2)::double precision,
         gym.haversine_meters(p_lat, p_lon, g.latitude, g.longitude) <= g.radius_meters,
         exists (
           select 1 from gym.attendance a
           where a.gym_id = g.id
             and a.attendance_date = gym.user_local_date()
         )
  from gym.gyms g
  where g.is_active
  order by gym.haversine_meters(p_lat, p_lon, g.latitude, g.longitude) asc;
$$;

-- ----------------------------------------------------------------------------
-- today_visits : what the caller has already marked today, in order.
--
-- The Today screen needs this to decide which place the orb is aiming at: the
-- nearest place you have NOT been to yet, rather than simply the nearest one.
-- SECURITY INVOKER -- "attendance: read own" and "gyms: read own" do the work.
-- ----------------------------------------------------------------------------
create or replace function gym.today_visits()
returns table (
  id              uuid,
  gym_id          uuid,
  gym_name        text,
  accent          text,
  attendance_date date,
  checked_in_at   timestamptz,
  distance_meters double precision,
  mood            text,
  note            text
)
language sql
stable
security invoker
set search_path = gym, pg_temp
as $$
  select a.id, a.gym_id, g.name, g.accent, a.attendance_date,
         a.checked_in_at, a.distance_meters, a.mood, a.note
  from gym.attendance a
  join gym.gyms g on g.id = a.gym_id
  where a.attendance_date = gym.user_local_date()
  order by a.checked_in_at asc;
$$;

-- ----------------------------------------------------------------------------
-- check_in : the heart of the app.
--
--   * scores every active place of the caller by distance, and by whether it
--     has already been marked today
--   * picks the nearest IN-RANGE place that is still unmarked -- this is the
--     whole multi-place change: standing at badminton in the evening no longer
--     collides with this morning's gym row
--   * recomputes the distance server-side and writes one row
--
-- Returns jsonb { status, ... } where status is one of
--   'checked_in' | 'already_checked_in' | 'too_far' | 'no_gyms'
--
-- 'already_checked_in' now has a narrower meaning than it used to: not "you
-- have marked today" but "the place you are standing in is already marked
-- today". Being done at the gym says nothing about the badminton court.
--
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
  v_pick     record;
  v_row      gym.attendance%rowtype;
  v_existing record;
  v_count    int;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if p_lat is null or p_lon is null
     or p_lat not between -90 and 90 or p_lon not between -180 and 180 then
    raise exception 'invalid coordinates' using errcode = '22023';
  end if;

  v_today := gym.user_local_date();

  -- One pass over the caller's places, ranked by what we would rather do.
  -- The ORDER BY *is* the decision, so the branches below only have to read
  -- the winner rather than re-query for each case:
  --
  --   0  in range, not yet marked   -> mark it. This is the multi-place case:
  --                                    badminton at 9pm outranks the gym you
  --                                    already did at 7am even if the gym is
  --                                    marginally closer.
  --   1  in range, already marked   -> 'already_checked_in'
  --   2  out of range, not marked   -> 'too_far', and this is the one worth
  --                                    walking towards
  --   3  out of range, marked       -> 'too_far', only when everything is done
  --
  -- p_gym_id narrows the field to a single place when the client names one,
  -- which the Today screen does so that what the orb promised is what lands.
  select s.* into v_pick
  from (
    select g.id, g.name, g.accent, g.radius_meters,
           gym.haversine_meters(p_lat, p_lon, g.latitude, g.longitude) as dist,
           exists (
             select 1 from gym.attendance a
             where a.user_id = v_user
               and a.gym_id = g.id
               and a.attendance_date = v_today
           ) as done
    from gym.gyms g
    where g.user_id = v_user
      and g.is_active
      and (p_gym_id is null or g.id = p_gym_id)
  ) s
  order by
    case
      when s.dist <= s.radius_meters and not s.done then 0
      when s.dist <= s.radius_meters                then 1
      when not s.done                               then 2
      else                                               3
    end,
    s.dist asc
  limit 1;

  if not found then
    return jsonb_build_object(
      'status',  'no_gyms',
      'message', case when p_gym_id is null
                      then 'Add a gym location first.'
                      else 'That place is not on your map.' end
    );
  end if;

  -- Standing inside a fence that already holds today's mark. A calm "done",
  -- not a distance complaint -- and note this says nothing about the other
  -- places, which the caller can still walk to later today.
  if v_pick.dist <= v_pick.radius_meters and v_pick.done then
    select a.id, a.checked_in_at, a.distance_meters
      into v_existing
    from gym.attendance a
    where a.user_id = v_user and a.gym_id = v_pick.id and a.attendance_date = v_today;

    select count(*)::int into v_count
    from gym.attendance a
    where a.user_id = v_user and a.attendance_date = v_today;

    return jsonb_build_object(
      'status',          'already_checked_in',
      'id',              v_existing.id,
      'attendance_date', v_today,
      'checked_in_at',   v_existing.checked_in_at,
      'gym_id',          v_pick.id,
      'gym_name',        v_pick.name,
      'accent',          v_pick.accent,
      'distance_meters', v_existing.distance_meters,
      'visits_today',    v_count
    );
  end if;

  -- Out of range of everything worth marking.
  if v_pick.dist > v_pick.radius_meters then
    return jsonb_build_object(
      'status',          'too_far',
      'gym_id',          v_pick.id,
      'gym_name',        v_pick.name,
      'accent',          v_pick.accent,
      'distance_meters', round(v_pick.dist::numeric, 2),
      'radius_meters',   v_pick.radius_meters,
      -- true only when every place is already done, so the client can say
      -- "all wrapped up" instead of "go closer".
      'marked_today',    v_pick.done
    );
  end if;

  insert into gym.attendance (
    user_id, gym_id, attendance_date, latitude, longitude,
    accuracy_meters, distance_meters, note, mood
  )
  values (
    v_user, v_pick.id, v_today, p_lat, p_lon,
    p_accuracy, v_pick.dist, nullif(btrim(p_note), ''), p_mood
  )
  -- Lost a race with a concurrent tap on the SAME place. A concurrent tap on a
  -- different place is no longer a conflict at all and both rows land.
  on conflict (user_id, gym_id, attendance_date) do nothing
  returning * into v_row;

  if v_row.id is null then
    return jsonb_build_object(
      'status',          'already_checked_in',
      'attendance_date', v_today,
      'gym_id',          v_pick.id,
      'gym_name',        v_pick.name,
      'accent',          v_pick.accent
    );
  end if;

  select count(*)::int into v_count
  from gym.attendance a
  where a.user_id = v_user and a.attendance_date = v_today;

  return jsonb_build_object(
    'status',          'checked_in',
    'id',              v_row.id,
    'attendance_date', v_row.attendance_date,
    'checked_in_at',   v_row.checked_in_at,
    'gym_id',          v_pick.id,
    'gym_name',        v_pick.name,
    'accent',          v_pick.accent,
    'distance_meters', round(v_pick.dist::numeric, 2),
    'radius_meters',   v_pick.radius_meters,
    -- 1 on the first place of the day, 2 on the second. The UI says
    -- "2nd place today" with it instead of guessing.
    'visits_today',    v_count,
    -- Still unvisited and active, so the client can nudge onward.
    'places_remaining', (
      select count(*)::int
      from gym.gyms g
      where g.user_id = v_user and g.is_active and g.id <> v_pick.id
        and not exists (
          select 1 from gym.attendance a
          where a.user_id = v_user and a.gym_id = g.id and a.attendance_date = v_today
        )
    )
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- attendance_stats : streaks and totals for the dashboard.
--
-- THE STREAK RULE
--
--   Counted in DAYS. Broken by WEEKS.
--
-- The number on screen is days you actually showed up, because "47 days" means
-- something to a person and "9 weeks" does not. But whether the run survives is
-- judged a week at a time against profiles.weekly_goal: hit the goal and the
-- week passes, whatever shape it was. With a goal of 5 that buys two rest days
-- a week, and you never have to say in advance which two -- Sunday off, or a
-- double Wednesday and nothing Thursday, both pass.
--
-- Three rules keep it from being cruel:
--
--   * The CURRENT week is never judged. It is not finished, so it cannot have
--     been failed -- the streak does not collapse at 9am on Monday.
--   * A PAUSED week (gym.pauses) is skipped, not failed. The run bridges it.
--   * A PARTLY paused week has its goal reduced to the days that were actually
--     available, so a Wednesday-to-Friday holiday cannot fail an otherwise
--     good week.
--
-- Gaps-and-islands, same trick as before, but over weeks instead of days:
-- consecutive passing weeks share (week_index - row_number).
-- ----------------------------------------------------------------------------
create or replace function gym.attendance_stats()
returns jsonb
language sql
stable
security invoker
set search_path = gym, pg_temp
as $$
  with me as (
    select gym.user_local_date() as today,
           -- No profile row should be impossible, but a missing one must not
           -- make the dashboard blank. 5 is the schema default.
           coalesce((select p.weekly_goal from gym.profiles p where p.id = auth.uid()), 5)::int as goal
  ),
  visits as (
    -- RLS already restricts this to the caller's own rows.
    select a.attendance_date as d from gym.attendance a
  ),
  days as (
    select d, count(*)::int as visit_count
    from visits group by d
  ),
  -- Every declared day off, flattened. Overlapping pauses collapse here.
  paused as (
    select distinct g::date as d
    from gym.pauses pz
    cross join lateral generate_series(pz.starts_on, pz.ends_on, interval '1 day') g
  ),
  -- Monday-first, matching date_trunc('week', …) and the dot grid.
  span as (
    select date_trunc('week', least(
             coalesce((select min(d) from days),   (select today from me)),
             coalesce((select min(d) from paused), (select today from me))
           ))::date as first_week,
           date_trunc('week', (select today from me))::date as this_week
  ),
  weeks as (
    select g::date as wk
    from span, lateral generate_series(span.first_week, span.this_week, interval '7 days') g
  ),
  scored as (
    select w.wk,
           (select count(*)::int from days   dd where dd.d between w.wk and w.wk + 6) as day_count,
           (select coalesce(sum(dd.visit_count), 0)::int from days dd
              where dd.d between w.wk and w.wk + 6)                                  as visit_count,
           (select count(*)::int from paused pp where pp.d between w.wk and w.wk + 6) as paused_days,
           w.wk = (select this_week from span)                                        as is_current
    from weeks w
  ),
  judged as (
    select s.*,
           -- Goal, reduced to the days the week actually offered. A fully
           -- paused week needs 0 and therefore always passes.
           least((select goal from me), 7 - s.paused_days) as required,
           row_number() over (order by s.wk) as rn
    from scored s
  ),
  passing as (
    select *,
           rn - row_number() over (order by wk) as grp
    from judged
    -- The current week rides along unjudged; every finished week must earn it.
    where is_current or day_count >= required
  ),
  runs as (
    select grp,
           sum(day_count)::int   as days,      -- what the streak SHOWS
           sum(visit_count)::int as visits,    -- places, for the subtitle
           -- A run with no days is just the current, unjudged week sitting
           -- there empty -- report 0 weeks, not 1, or a brand-new account
           -- reads as already being one week into a streak.
           case when sum(day_count) = 0 then 0 else count(*)::int end as weeks,
           max(wk)               as last_week
    from passing group by grp
  ),
  current_run as (
    select * from runs
    where last_week = (select this_week from span)
    limit 1
  ),
  best_run as (
    -- Longest by days shown; a tie goes to the more recent run.
    select * from runs order by days desc, last_week desc limit 1
  )
  select jsonb_build_object(
    'total_days',   (select count(*)::int from days),
    'total_visits', (select count(*)::int from visits),

    'weekly_goal',           (select goal from me),

    'current_streak',        coalesce((select days   from current_run), 0),
    'current_streak_visits', coalesce((select visits from current_run), 0),
    'current_streak_weeks',  coalesce((select weeks  from current_run), 0),

    'longest_streak',        coalesce((select days   from best_run), 0),
    'longest_streak_visits', coalesce((select visits from best_run), 0),
    'longest_streak_weeks',  coalesce((select weeks  from best_run), 0),

    'this_month', (select count(*)::int from days
                   where date_trunc('month', d) = date_trunc('month', (select today from me))),

    'this_month_visits', (select count(*)::int from visits
                          where date_trunc('month', d) = date_trunc('month', (select today from me))),

    'this_week', (select coalesce(day_count, 0) from judged where is_current),

    -- What is left to keep this week alive, and whether it is already safe.
    'this_week_required',  (select coalesce(required, 0) from judged where is_current),
    'this_week_remaining', greatest(0, (select coalesce(required, 0) - coalesce(day_count, 0)
                                        from judged where is_current)),

    'paused_today', exists (select 1 from paused where d = (select today from me)),

    'last_visit', (select max(d) from days),

    'checked_in_today', exists (select 1 from days where d = (select today from me)),

    'visits_today', (select count(*)::int from visits where d = (select today from me)),

    'busiest_day_visits', coalesce((select max(visit_count) from days), 0)
  );
$$;

-- ----------------------------------------------------------------------------
-- attendance_calendar : the days lit up in one month, for the dot grid.
--
-- Aggregated per DAY, not per visit. The grid draws one dot per date, and the
-- caller also counts rows to say "12 of 30 days lit up" -- handing it one row
-- per visit would quietly turn that into "14 of 30" on a two-place month.
-- The individual visits ride along in `places` for the tooltip.
--
-- DROP first: the return columns changed shape (42P13 otherwise).
-- ----------------------------------------------------------------------------
drop function if exists gym.attendance_calendar(int, int);

create function gym.attendance_calendar(
  p_year  int,
  p_month int
)
returns table (
  attendance_date date,
  visit_count     int,
  accents         text[],
  places          jsonb
)
language sql
stable
security invoker
set search_path = gym, pg_temp
as $$
  select
    a.attendance_date,
    count(*)::int,
    -- Distinct accents in visit order, so a two-place dot can be drawn as a
    -- two-colour split rather than silently taking the last one's colour.
    array_agg(distinct g.accent),
    jsonb_agg(
      jsonb_build_object(
        'gym_id',        a.gym_id,
        'gym_name',      g.name,
        'accent',        g.accent,
        'checked_in_at', a.checked_in_at,
        'mood',          a.mood,
        'note',          a.note
      )
      order by a.checked_in_at
    )
  from gym.attendance a
  join gym.gyms g on g.id = a.gym_id
  where a.attendance_date >= make_date(p_year, p_month, 1)
    and a.attendance_date <  (make_date(p_year, p_month, 1) + interval '1 month')::date
  group by a.attendance_date
  order by a.attendance_date;
$$;

-- ----------------------------------------------------------------------------
-- place_stats : how much each pinned place has actually been used.
--
-- One row per PLACE, not per visit -- the whole point is the comparison, so
-- "42 at the gym, 3 at the hotel" has to come back as two rows a list can draw
-- side by side.
--
-- Three deliberate choices:
--
--   * LEFT JOIN, so a place you pinned and never went to still appears, at
--     zero. A place missing from this list would read as a bug, not a nudge.
--   * Inactive places are included. Resting a place stops it counting for new
--     check-ins; it does not unhappen the ones already logged.
--   * `visits` is a plain count because one visit per place per day is a
--     constraint (attendance_one_per_place_per_day) -- visits and days are the
--     same number here, so reporting both would just invite the reader to
--     wonder why they never differ.
--
-- `typical_hour` is read in the profile's own timezone, which is what makes it
-- worth having: it is the line between a 7am gym and a 9pm badminton court.
-- ----------------------------------------------------------------------------
create or replace function gym.place_stats()
returns table (
  gym_id       uuid,
  name         text,
  accent       text,
  is_active    boolean,
  visits       int,
  this_month   int,
  this_year    int,
  first_visit  date,
  last_visit   date,
  days_since   int,
  typical_hour int
)
language sql
stable
security invoker
set search_path = gym, pg_temp
as $$
  with me as (
    select gym.user_local_date() as today,
           -- Same fallback as everywhere else: a missing profile must not blank
           -- the page, it just means the clock reads in UTC.
           coalesce((select p.timezone from gym.profiles p where p.id = auth.uid()), 'UTC') as tz
  )
  select
    g.id,
    g.name,
    g.accent,
    g.is_active,
    count(a.id)::int,
    count(a.id) filter (
      where date_trunc('month', a.attendance_date) = date_trunc('month', me.today)
    )::int,
    count(a.id) filter (
      where date_trunc('year', a.attendance_date) = date_trunc('year', me.today)
    )::int,
    min(a.attendance_date),
    max(a.attendance_date),
    (me.today - max(a.attendance_date))::int,
    -- mode() ignores nulls and returns null for an empty group, so a place with
    -- no visits comes back with no hour rather than a misleading midnight.
    (mode() within group (
      order by extract(hour from a.checked_in_at at time zone me.tz)
    ))::int
  from gym.gyms g
  cross join me
  -- RLS scopes both sides to the caller; the join cannot reach anyone else's
  -- rows even though it names no user_id.
  left join gym.attendance a on a.gym_id = g.id
  group by g.id, g.name, g.accent, g.is_active, me.today, me.tz
  order by count(a.id) desc, g.name;
$$;

-- ----------------------------------------------------------------------------
-- attendance_year : one row per lit-up day across a whole year.
--
-- Same idea as attendance_calendar, deliberately lighter: a year is up to 365
-- rows and the heatmap draws squares, not tooltip essays, so the per-visit
-- jsonb is traded for two small arrays. Names still ride along because a
-- square with no way to ask "which place?" is just decoration.
--
-- Empty days are absent rather than zero-filled -- the grid already knows which
-- dates exist, and sending 300 zeroes to say "nothing happened" is waste.
-- ----------------------------------------------------------------------------
create or replace function gym.attendance_year(p_year int)
returns table (
  attendance_date date,
  visit_count     int,
  accents         text[],
  place_names     text[]
)
language sql
stable
security invoker
set search_path = gym, pg_temp
as $$
  select
    a.attendance_date,
    count(*)::int,
    array_agg(distinct g.accent),
    array_agg(g.name order by g.name)
  from gym.attendance a
  join gym.gyms g on g.id = a.gym_id
  where a.attendance_date >= make_date(p_year, 1, 1)
    and a.attendance_date <  make_date(p_year + 1, 1, 1)
  group by a.attendance_date
  order by a.attendance_date;
$$;

-- ----------------------------------------------------------------------------
-- attendance_rhythm : when you actually go.
--
-- Two histograms, both read in the profile's own timezone -- which is the whole
-- point. `checked_in_at` is a timestamptz, so reading it in UTC would tell an
-- Indian 7am lifter they are a 1:30am person.
--
-- Hours are bucketed on the CLOCK (the hour you walked in), weekdays on the
-- attendance DATE (the day it counted for). Those can disagree for a late-night
-- visit, and each side is the one its own question wants.
--
-- Both series come back complete, 0..23 and 1..7, zeroes included: a bar chart
-- with missing categories silently changes shape, and a quiet Wednesday is a
-- finding, not an absence.
-- ----------------------------------------------------------------------------
create or replace function gym.attendance_rhythm()
returns jsonb
language sql
stable
security invoker
set search_path = gym, pg_temp
as $$
  with me as (
    select coalesce((select p.timezone from gym.profiles p where p.id = auth.uid()), 'UTC') as tz
  ),
  v as (
    -- RLS already restricts this to the caller's own rows.
    select extract(hour   from a.checked_in_at at time zone me.tz)::int as h,
           extract(isodow from a.attendance_date)::int                  as dow,
           a.attendance_date                                            as d
    from gym.attendance a
    cross join me
  ),
  hours as (
    select s.h, (select count(*)::int from v where v.h = s.h) as visits
    from generate_series(0, 23) as s(h)
  ),
  dows as (
    select s.dow, (select count(*)::int from v where v.dow = s.dow) as visits
    from generate_series(1, 7) as s(dow)
  )
  select jsonb_build_object(
    'total_visits', (select count(*)::int from v),
    'first_visit',  (select min(d) from v),
    'last_visit',   (select max(d) from v),

    'by_hour',    (select jsonb_agg(jsonb_build_object('hour', h,   'visits', visits) order by h)   from hours),
    'by_weekday', (select jsonb_agg(jsonb_build_object('dow',  dow, 'visits', visits) order by dow) from dows),

    -- mode() returns null on an empty table, which is exactly what a brand-new
    -- account should get: no claim at all rather than a confident midnight.
    'typical_hour',    (select mode() within group (order by h)   from v),
    'typical_weekday', (select mode() within group (order by dow) from v),
    'earliest_hour',   (select min(h) from v),
    'latest_hour',     (select max(h) from v)
  );
$$;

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
-- Guard: no overloads of the client-callable RPCs.
--
-- PostgREST resolves an RPC by NAME, not by signature. The moment two functions
-- in this schema share a name it cannot choose between them and refuses BOTH
-- with PGRST203 -- which surfaces in the app as a flat 400 on an endpoint that
-- was working a minute earlier. An overload of a client-callable function is
-- therefore never merely unused; it breaks the original.
--
-- So anything sharing a name with one of the five RPCs below, and not being the
-- exact signature this file defines, is dropped. Compared by OID rather than by
-- rendered argument text, so the match cannot drift on formatting.
--
-- Each drop raises a NOTICE naming what went, because deleting a function
-- someone wrote should never be silent -- read the Results pane after running.
-- Nothing here touches a table, a row, or any function outside those five names.
-- ----------------------------------------------------------------------------
do $do$
declare
  fn record;
begin
  for fn in
    select p.oid::regprocedure           as sig,
           p.oid::regprocedure::text     as label   -- resolve BEFORE dropping
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'gym'
      and p.prokind = 'f'
      and p.proname in ('check_in', 'nearby_gyms', 'today_visits',
                        'attendance_stats', 'attendance_calendar', 'place_stats',
                        'attendance_year', 'attendance_rhythm', 'delete_my_account')
      and p.oid not in (
        coalesce(to_regprocedure('gym.check_in(double precision,double precision,double precision,uuid,text,text)'), 0),
        coalesce(to_regprocedure('gym.nearby_gyms(double precision,double precision)'), 0),
        coalesce(to_regprocedure('gym.today_visits()'), 0),
        coalesce(to_regprocedure('gym.attendance_stats()'), 0),
        coalesce(to_regprocedure('gym.attendance_calendar(integer,integer)'), 0),
        coalesce(to_regprocedure('gym.place_stats()'), 0),
        coalesce(to_regprocedure('gym.attendance_year(integer)'), 0),
        coalesce(to_regprocedure('gym.attendance_rhythm()'), 0),
        coalesce(to_regprocedure('gym.delete_my_account()'), 0)
      )
  loop
    execute format('drop function %s', fn.sig);
    raise notice 'dropped stray overload % -- PostgREST cannot resolve overloaded RPCs', fn.label;
  end loop;
end
$do$;
