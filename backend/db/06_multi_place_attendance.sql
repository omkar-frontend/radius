-- ============================================================================
--  Radius — 06_multi_place_attendance.sql
--
--  Upgrade an already-deployed database from
--      one mark per day      ->  one mark per PLACE per day
--  so the gym at 7am and the badminton court at 9pm are two separate marks
--  instead of the second one bouncing off the first.
--
--  WHEN YOU NEED THIS
--    Only if you ran an earlier 01_schema.sql. A fresh install gets the new
--    constraint from 01_schema.sql directly and can skip this file.
--
--  HOW TO RUN
--    Paste this file into the Supabase SQL Editor and Run, THEN re-run
--    02_functions.sql followed by 04_policies_and_grants.sql.
--    (Or skip all three and just re-run 00_all_in_one.sql, which now carries
--     the same migration and is idempotent.)
--
--    02 matters as much as this file does: without the new check_in() the
--    constraint is loose but the function still refuses the second place.
--    04 matters because 02 DROPs two functions whose return shape changed, and
--    a dropped function takes its GRANTs with it.
--
--  SAFETY
--    Nothing is deleted and no row is rewritten. The old constraint was
--    strictly tighter than the new one, so every row already in the table
--    satisfies what replaces it. Re-running changes nothing.
-- ============================================================================

do $$
begin
  if to_regclass('gym.attendance') is null then
    raise exception 'gym.attendance does not exist. Run 01_schema.sql first.';
  end if;

  -- The old rule.
  if exists (
    select 1 from pg_constraint
    where conrelid = 'gym.attendance'::regclass
      and conname  = 'attendance_one_per_day'
  ) then
    alter table gym.attendance drop constraint attendance_one_per_day;
    raise notice 'dropped attendance_one_per_day';
  else
    raise notice 'attendance_one_per_day already gone -- nothing to drop';
  end if;

  -- The new one.
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'gym.attendance'::regclass
      and conname  = 'attendance_one_per_place_per_day'
  ) then
    alter table gym.attendance
      add constraint attendance_one_per_place_per_day
      unique (user_id, gym_id, attendance_date);
    raise notice 'added attendance_one_per_place_per_day';
  else
    raise notice 'attendance_one_per_place_per_day already present';
  end if;
end $$;

comment on table gym.attendance is
  'One check-in per user per place per calendar day (their local time).';

-- PostgREST answers from a cached picture of the database.
notify pgrst, 'reload schema';

-- ----------------------------------------------------------------------------
-- Report — confirm what the table now enforces, and what it would allow.
-- ----------------------------------------------------------------------------
select
  'unique constraints on gym.attendance' as what,
  string_agg(conname, ', ' order by conname) as detail
from pg_constraint
where conrelid = 'gym.attendance'::regclass and contype = 'u'

union all

-- Should be 0 before and after: the migration cannot create duplicates, it can
-- only stop rejecting rows that were never written in the first place.
select
  'days that already hold more than one place',
  count(*)::text
from (
  select user_id, attendance_date
  from gym.attendance
  group by user_id, attendance_date
  having count(*) > 1
) m;
