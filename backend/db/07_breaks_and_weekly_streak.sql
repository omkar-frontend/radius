-- ============================================================================
--  Radius — 07_breaks_and_weekly_streak.sql
--
--  Two changes that belong together:
--
--    1. gym.pauses  — declared time off (holiday, injury, illness).
--    2. The streak is now judged a WEEK at a time against profiles.weekly_goal
--       instead of demanding an unbroken chain of days. It is still REPORTED
--       in days, because "47 days" means something and "9 weeks" does not.
--
--  Why: weekly_goal already existed in the schema, the API and the Settings
--  screen -- and nothing read it. The app asked how many days a week you were
--  aiming for and then failed you for missing a Sunday. This wires it up.
--
--  HOW TO RUN
--    Paste this file, Run, THEN re-run 02_functions.sql and
--    04_policies_and_grants.sql. Or skip all three and re-run
--    00_all_in_one.sql, which now carries all of it and is idempotent.
--
--  SAFETY
--    Adds one table. No existing row is read, rewritten or deleted.
--    Re-running changes nothing.
--
--  WHAT WILL VISIBLY CHANGE
--    Streak numbers move, because the rule moved. A run that a stray rest day
--    had reset can now be much longer; a run kept alive by a daily chain of
--    1-day weeks under a goal of 5 can get shorter. Nothing is lost either
--    way -- the underlying check-ins are untouched and the number is
--    recomputed from them on every read.
-- ============================================================================

do $$
begin
  if to_regclass('gym.profiles') is null then
    raise exception 'gym.profiles does not exist. Run 01_schema.sql first.';
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 1. The table.
--
--    Ranges are inclusive at both ends, which is how a person reads
--    "away 14-22 Sep". Overlaps are allowed and simply merge: the streak maths
--    only ever asks "is this date paused?", so declaring the same week twice is
--    harmless -- and that is what lets this avoid an exclusion constraint, and
--    therefore the btree_gist extension.
-- ----------------------------------------------------------------------------
create table if not exists gym.pauses (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid        not null references auth.users (id) on delete cascade,
  starts_on  date        not null,
  ends_on    date        not null,
  reason     text        not null default 'other'
                         check (reason in ('holiday','injured','ill','other')),
  note       text        check (char_length(note) <= 120),
  created_at timestamptz not null default now(),
  constraint pauses_ordered check (ends_on >= starts_on),
  -- A pause is a plan, not a life sentence. The cap stops one row from
  -- freezing a streak indefinitely by accident.
  constraint pauses_sane_length check (ends_on - starts_on <= 180)
);

comment on table gym.pauses is
  'Declared time off. Weeks it covers are skipped by the streak, not failed.';

create index if not exists pauses_user_range_idx
  on gym.pauses (user_id, starts_on, ends_on);

-- ----------------------------------------------------------------------------
-- 2. Privileges and RLS.
--
--    Unlike gym.attendance, ordinary INSERT is fine here: a pause claims no
--    location and earns no credit. It cannot be used to fake having shown up,
--    only to stop a week being judged -- so there is nothing to forge.
-- ----------------------------------------------------------------------------
grant select, insert, update, delete on gym.pauses to authenticated;

alter table gym.pauses enable row level security;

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

notify pgrst, 'reload schema';

-- ----------------------------------------------------------------------------
-- 3. Report.
-- ----------------------------------------------------------------------------
select 'gym.pauses exists'      as what, (to_regclass('gym.pauses') is not null)::text as detail
union all
select 'policies on pauses',    coalesce(string_agg(cmd, ', ' order by cmd), '(none!)')
  from pg_policies where schemaname = 'gym' and tablename = 'pauses'
union all
select 'RLS enabled',           (select c.relrowsecurity::text from pg_class c
                                 join pg_namespace n on n.oid = c.relnamespace
                                 where n.nspname='gym' and c.relname='pauses')
union all
select 'NEXT STEP',             're-run 02_functions.sql + 04_policies_and_grants.sql (or 00_all_in_one.sql)';
