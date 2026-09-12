-- ============================================================================
--  Radius — 01_schema.sql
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
-- gym.attendance : one row per user per PLACE per calendar day
--
-- Deliberately not one row per day. A day can hold the gym at 7am and the
-- badminton court at 9pm -- two different places, two real visits, two rows.
-- What stays once-per-day is a visit to the *same* place: walking back out and
-- in again at lunchtime must not mint a second row.
--
-- "Did I show up today?" is therefore a question about the set of rows for a
-- date, not about a single row -- see gym.attendance_stats(), which counts
-- streaks over DISTINCT dates so a two-place day is still one day of streak.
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
  -- The rule: one attendance mark per person per place per day.
  constraint attendance_one_per_place_per_day unique (user_id, gym_id, attendance_date)
);

comment on table  gym.attendance is 'One check-in per user per place per calendar day (their local time).';
comment on column gym.attendance.distance_meters is
  'Server-computed distance from the gym centre at the moment of check-in.';

create index if not exists attendance_user_date_idx
  on gym.attendance (user_id, attendance_date desc);
create index if not exists attendance_gym_idx on gym.attendance (gym_id);

-- ----------------------------------------------------------------------------
-- Migration: one-per-day  ->  one-per-place-per-day
--
-- `create table if not exists` above does nothing to a table that already
-- exists, so an installed database would keep the old, stricter constraint and
-- silently refuse the second place of the day. This block is the only thing
-- that moves it, and it is why re-running 00_all_in_one.sql is a real upgrade
-- and not just a no-op.
--
-- No data can be lost: the old constraint was strictly tighter, so every row
-- already in the table satisfies the new one.
-- ----------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from pg_constraint
    where conrelid = 'gym.attendance'::regclass
      and conname  = 'attendance_one_per_day'
  ) then
    alter table gym.attendance drop constraint attendance_one_per_day;
    raise notice 'dropped attendance_one_per_day (one mark per day)';
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'gym.attendance'::regclass
      and conname  = 'attendance_one_per_place_per_day'
  ) then
    alter table gym.attendance
      add constraint attendance_one_per_place_per_day
      unique (user_id, gym_id, attendance_date);
    raise notice 'added attendance_one_per_place_per_day';
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- gym.pauses : days you told the app you would be away
--
-- Holiday, injury, illness. Nothing in the data can tell these apart from
-- giving up -- two weeks in Goa and two weeks with a fever look exactly like
-- two weeks of nothing -- so they have to be declared rather than inferred.
--
-- A paused week is SKIPPED by the streak, not failed: the run bridges it and
-- carries on at the number it had. Pauses also silence the evening reminder,
-- because being nudged about the gym while you have flu is obnoxious.
--
-- Ranges are inclusive at both ends, which is how a person reads "away 14-22
-- Sep". Overlaps are allowed and simply merge -- the streak maths only ever
-- asks "is this date paused?", so declaring the same week twice is harmless
-- and needs no exclusion constraint (and no btree_gist extension).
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
  -- A pause is a plan, not a life sentence. The cap stops a single row from
  -- freezing a streak indefinitely by accident.
  constraint pauses_sane_length check (ends_on - starts_on <= 180)
);

comment on table gym.pauses is
  'Declared time off. Weeks it covers are skipped by the streak, not failed.';

create index if not exists pauses_user_range_idx
  on gym.pauses (user_id, starts_on, ends_on);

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
