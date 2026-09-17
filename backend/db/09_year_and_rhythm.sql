-- ============================================================================
--  Radius - 09_year_and_rhythm.sql
--
--  Two read-only functions behind the new Year screen:
--
--    gym.attendance_year(year)  - every lit-up day of a year, for the heatmap.
--    gym.attendance_rhythm()    - when you go: by hour, and by weekday.
--
--  Why: checked_in_at has been stored since the first check-in and nothing has
--  ever read it. "You are a 7am person" is sitting in the table already.
--
--  HOW TO RUN
--    Paste this file into the Supabase SQL Editor and Run, THEN re-run
--    04_policies_and_grants.sql so the two functions are granted to
--    `authenticated`. (Or skip both and re-run 00_all_in_one.sql.)
--
--  SAFETY
--    Read-only. Adds two functions; touches no table, no row, no policy.
--    Re-running changes nothing.
-- ============================================================================

do $$
begin
  if to_regclass('gym.attendance') is null then
    raise exception 'gym.attendance does not exist. Run 01_schema.sql first.';
  end if;
end $$;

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
-- Granted here too, so this file alone leaves working endpoints. 04 re-derives
-- every grant from scratch and arrives at the same place.
-- ----------------------------------------------------------------------------
revoke all on function gym.attendance_year(int) from public, anon, authenticated;
revoke all on function gym.attendance_rhythm()  from public, anon, authenticated;
grant execute on function gym.attendance_year(int) to authenticated;
grant execute on function gym.attendance_rhythm()  to authenticated;

notify pgrst, 'reload schema';

select 'attendance_year exists'   as what,
       (to_regprocedure('gym.attendance_year(integer)') is not null)::text as detail
union all
select 'attendance_rhythm exists',
       (to_regprocedure('gym.attendance_rhythm()') is not null)::text
union all
select 'NEXT STEP', 're-run 04_policies_and_grants.sql (or 00_all_in_one.sql)';
