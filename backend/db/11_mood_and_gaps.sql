-- ============================================================================
--  Radius - 11_mood_and_gaps.sql
--
--  Two read-only functions for the two things the table already knows and has
--  never been asked:
--
--    gym.attendance_mood()  - how you felt, by time of day and by place.
--    gym.attendance_gaps()  - the absences, named: longest gap, longest run.
--
--  Why: `mood` has been collected since the journal shipped and is write-only
--  -- the export dumps it and nothing reads it back. And the heatmap draws
--  every empty day beautifully without ever saying how long the empty runs
--  were, which is the half of the picture that is actually actionable.
--
--  HOW TO RUN
--    Paste this file into the Supabase SQL Editor and Run, THEN re-run
--    04_policies_and_grants.sql so the two functions are granted to
--    `authenticated`.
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
-- attendance_mood : how you felt, cut two ways.
--
-- Read in the profile's own timezone for the same reason attendance_rhythm is:
-- bucketing a timestamptz in UTC would file an Indian 7am session under "night".
--
-- Both cuts carry `visits` AND `recorded`. They are not the same number -- mood
-- is optional, and most visits have none -- and a bar drawn from 3 moods out of
-- 90 visits would be a confident lie. Sending both lets the screen decide when
-- it has earned the right to say something, the same way rhythmLine() refuses
-- to call you a 7am person off four visits.
--
-- All four moods and all four bands come back whether or not they occurred,
-- zeroes included: a stacked bar with categories missing silently changes
-- shape, and a band you never train in is a finding, not an absence.
--
-- `score` is the mood average on a 0-3 scale, for ordering and for picking a
-- best band. It is deliberately NOT the thing drawn -- the counts are. An
-- average of 2.4 implies a precision four buckets cannot carry.
-- ----------------------------------------------------------------------------
create or replace function gym.attendance_mood()
returns jsonb
language sql
stable
security invoker
set search_path = gym, pg_temp
as $$
  with me as (
    select coalesce((select p.timezone from gym.profiles p where p.id = auth.uid()), 'UTC') as tz
  ),
  moods (mood, weight, ord) as (
    values ('great', 3, 1), ('good', 2, 2), ('okay', 1, 3), ('tired', 0, 4)
  ),
  -- Four bands, not the seven that rhythmLine() uses for its sentence. Mood is
  -- sparse -- it is optional on every visit -- so slicing it seven ways leaves
  -- single-digit buckets that say nothing. Night wraps midnight, hence `else`.
  bands (band, label, from_hour, to_hour, ord) as (
    values ('morning', 'Morning',  5, 11, 1),
           ('midday',  'Midday',  11, 16, 2),
           ('evening', 'Evening', 16, 21, 3),
           ('night',   'Night',   21,  5, 4)
  ),
  raw as (
    -- RLS already restricts this to the caller's own rows.
    select a.mood,
           a.gym_id,
           extract(hour from a.checked_in_at at time zone me.tz)::int as h
    from gym.attendance a
    cross join me
  ),
  v as (
    select mood, gym_id,
           case when h >=  5 and h < 11 then 'morning'
                when h >= 11 and h < 16 then 'midday'
                when h >= 16 and h < 21 then 'evening'
                else 'night'
           end as band
    from raw
  )
  select jsonb_build_object(
    'visits',     (select count(*)::int from v),
    'recorded',   (select count(*)::int from v where mood is not null),
    'unrecorded', (select count(*)::int from v where mood is null),

    -- mode() returns null on an empty set, which is what an account with no
    -- moods logged should get: no claim at all rather than a cheerful "great".
    'typical_mood', (select mode() within group (order by mood) from v where mood is not null),

    'by_mood', (
      select jsonb_agg(jsonb_build_object(
               'mood',   m.mood,
               'visits', (select count(*)::int from v where v.mood = m.mood)
             ) order by m.ord)
      from moods m
    ),

    'by_band', (
      select jsonb_agg(jsonb_build_object(
               'band',      b.band,
               'label',     b.label,
               'from_hour', b.from_hour,
               'to_hour',   b.to_hour,
               'visits',    (select count(*)::int from v where v.band = b.band),
               'recorded',  (select count(*)::int from v where v.band = b.band and v.mood is not null),
               'score',     (select round(avg(m.weight)::numeric, 2)
                             from v join moods m on m.mood = v.mood
                             where v.band = b.band),
               'by_mood',   (select jsonb_object_agg(m2.mood,
                               (select count(*)::int from v where v.band = b.band and v.mood = m2.mood))
                             from moods m2)
             ) order by b.ord)
      from bands b
    ),

    -- Places you have never marked are left out entirely: "0 visits, no mood"
    -- is a row about nothing, and a pinned-but-unused place is already visible
    -- on the Places screen.
    'by_place', coalesce((
      select jsonb_agg(jsonb_build_object(
               'gym_id',   g.id,
               'name',     g.name,
               'accent',   g.accent,
               'visits',   (select count(*)::int from v where v.gym_id = g.id),
               'recorded', (select count(*)::int from v where v.gym_id = g.id and v.mood is not null),
               'score',    (select round(avg(m.weight)::numeric, 2)
                            from v join moods m on m.mood = v.mood
                            where v.gym_id = g.id),
               'by_mood',  (select jsonb_object_agg(m2.mood,
                              (select count(*)::int from v where v.gym_id = g.id and v.mood = m2.mood))
                            from moods m2)
             ) order by (select count(*)::int from v where v.gym_id = g.id) desc, g.name)
      from gym.gyms g
      where exists (select 1 from v where v.gym_id = g.id)
    ), '[]'::jsonb)
  );
$$;

-- ----------------------------------------------------------------------------
-- attendance_gaps : the absences, measured.
--
-- Gaps and islands, on DISTINCT dates -- a two-place Tuesday is one day here,
-- because this is a question about days you showed up, not visits you made.
-- Subtracting the row number from the date leaves a constant across any
-- unbroken run and a new constant after every break; that constant is the run.
--
-- `longest_gap` counts only CLOSED gaps -- ones you came back from. An absence
-- still running is not yet a length, and letting an ongoing silence quietly
-- become your record would be the app scolding you. It is reported separately
-- as `current_gap`, which is 0 on a day you have already marked.
--
-- `comebacks` is the count of closed gaps of a week or more: the number of
-- times you stopped and started again, which is the statistic nobody keeps
-- about themselves and the only one here that predicts anything.
-- ----------------------------------------------------------------------------
create or replace function gym.attendance_gaps()
returns jsonb
language sql
stable
security invoker
set search_path = gym, pg_temp
as $$
  with me as (
    select coalesce((select p.timezone from gym.profiles p where p.id = auth.uid()), 'UTC') as tz
  ),
  today as (select (now() at time zone (select tz from me))::date as d),
  days as (select distinct a.attendance_date as day from gym.attendance a),
  islands as (
    select day, day - (row_number() over (order by day))::int as island from days
  ),
  runs as (
    select min(day) as from_day, max(day) as to_day, count(*)::int as days
    from islands group by island
  ),
  -- The empty days themselves, so `from`/`to` read as "nothing happened
  -- between these two dates inclusive". A null `days` on the final row (no
  -- next visit yet) drops out of `closed` on its own.
  gaps as (
    select day + 1                                        as from_day,
           (lead(day) over (order by day)) - 1            as to_day,
           ((lead(day) over (order by day)) - day - 1)::int as days
    from days
  ),
  closed as (select * from gaps where days > 0)
  select jsonb_build_object(
    'first_visit',  (select min(day) from days),
    'last_visit',   (select max(day) from days),
    'days_marked',  (select count(*)::int from days),
    'days_tracked', (select ((select d from today) - min(day) + 1)::int from days),
    'current_gap',  (select ((select d from today) - max(day))::int from days),
    'comebacks',    (select count(*)::int from closed c where c.days >= 7),

    -- Qualified throughout: `days` is both a CTE up there and a column here,
    -- and an unqualified one would be resolvable-but-unreadable.
    'longest_run', (select jsonb_build_object('days', r.days, 'from', r.from_day, 'to', r.to_day)
                    from runs r order by r.days desc, r.from_day limit 1),
    'longest_gap', (select jsonb_build_object('days', c.days, 'from', c.from_day, 'to', c.to_day)
                    from closed c order by c.days desc, c.from_day limit 1)
  );
$$;

-- ----------------------------------------------------------------------------
-- Granted here too, so this file alone leaves working endpoints. 04 re-derives
-- every grant from scratch and arrives at the same place.
-- ----------------------------------------------------------------------------
revoke all on function gym.attendance_mood() from public, anon, authenticated;
revoke all on function gym.attendance_gaps() from public, anon, authenticated;
grant execute on function gym.attendance_mood() to authenticated;
grant execute on function gym.attendance_gaps() to authenticated;

notify pgrst, 'reload schema';

select 'attendance_mood exists' as what,
       (to_regprocedure('gym.attendance_mood()') is not null)::text as detail
union all
select 'attendance_gaps exists',
       (to_regprocedure('gym.attendance_gaps()') is not null)::text
union all
select 'NEXT STEP', 're-run 04_policies_and_grants.sql';
