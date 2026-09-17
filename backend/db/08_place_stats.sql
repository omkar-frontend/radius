-- ============================================================================
--  Radius - 08_place_stats.sql
--
--  Adds gym.place_stats(): one row per pinned place, with how often you have
--  actually been there.
--
--  Why: the app has been multi-place since 06, and nothing anywhere said which
--  places were carrying the habit. "42 visits at the gym, 3 at the hotel gym"
--  is the question a second pin immediately raises, and until now the only
--  answer was to count the journal by eye.
--
--  HOW TO RUN
--    Paste this file into the Supabase SQL Editor and Run, THEN re-run
--    04_policies_and_grants.sql so the new function is granted to
--    `authenticated` -- a function nobody may execute is invisible to the API.
--    (Or skip both and re-run 00_all_in_one.sql, which carries this and is
--     idempotent.)
--
--  SAFETY
--    Read-only. Adds one function; touches no table, no row, no policy.
--    Re-running changes nothing.
--
--  WHAT WILL VISIBLY CHANGE
--    The Places screen grows a line of numbers per card. Nothing about
--    check-in, streaks or the calendar moves -- this only reads.
-- ============================================================================

do $$
begin
  if to_regclass('gym.attendance') is null then
    raise exception 'gym.attendance does not exist. Run 01_schema.sql first.';
  end if;
  if to_regprocedure('gym.user_local_date()') is null then
    raise exception 'gym.user_local_date() does not exist. Run 02_functions.sql first.';
  end if;
end $$;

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
-- Granted here as well as in 04, so this file alone leaves a working endpoint.
-- 04 re-derives every grant from scratch and will arrive at the same place.
-- ----------------------------------------------------------------------------
revoke all on function gym.place_stats() from public, anon, authenticated;
grant execute on function gym.place_stats() to authenticated;

-- PostgREST answers from a cached picture of the schema; a function it has not
-- seen yet comes back as PGRST202 even though it exists.
notify pgrst, 'reload schema';

-- ----------------------------------------------------------------------------
-- Report.
-- ----------------------------------------------------------------------------
select 'gym.place_stats exists' as what,
       (to_regprocedure('gym.place_stats()') is not null)::text as detail
union all
select 'executable by authenticated',
       has_function_privilege('authenticated', 'gym.place_stats()', 'execute')::text
union all
select 'NEXT STEP',
       're-run 04_policies_and_grants.sql (or 00_all_in_one.sql)';
