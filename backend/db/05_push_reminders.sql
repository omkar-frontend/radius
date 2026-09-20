-- ============================================================================
--  Radius - 05_push_reminders.sql
--
--  Evening nudges: "no mark yet today". Run this once, after 01-04, in the
--  Supabase SQL Editor. It is idempotent -- re-running changes nothing.
--
--  Why a table of subscriptions rather than a column on the profile: one
--  person installs the app on a phone and a laptop, and each install gets its
--  own endpoint and keys. Push is per-device, not per-user.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. The sender runs as service_role, and the gym schema was created by hand --
--    so nothing has granted that role even the right to look inside it. Without
--    this, every send fails with "permission denied for schema gym".
--
--    USAGE only: it may reach the two functions granted to it below, and has no
--    rights on any table in here.
-- ----------------------------------------------------------------------------
grant usage on schema gym to service_role;

-- ----------------------------------------------------------------------------
-- 1. When to nudge, kept on the profile next to the timezone it depends on.
-- ----------------------------------------------------------------------------
alter table gym.profiles
  add column if not exists reminder_enabled boolean  not null default false,
  add column if not exists reminder_hour    smallint not null default 20
                                            check (reminder_hour between 0 and 23);

comment on column gym.profiles.reminder_hour is
  'Local hour (0-23, in profiles.timezone) to nudge if the day is still unmarked.';

-- ----------------------------------------------------------------------------
-- 2. The subscriptions themselves.
-- ----------------------------------------------------------------------------
create table if not exists gym.push_subscriptions (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid        not null references auth.users (id) on delete cascade,
  -- The push service's URL for this install. Unique across everyone: a browser
  -- profile handed to a different account must move, not duplicate.
  endpoint      text        not null unique check (char_length(endpoint) between 8 and 2000),
  p256dh        text        not null,
  auth          text        not null,
  user_agent    text        check (char_length(user_agent) <= 400),
  created_at    timestamptz not null default now(),
  last_sent_at  timestamptz,
  -- Push services answer 404/410 once an install is gone. Counted rather than
  -- deleted on the first failure, because a transient 5xx is not a dead device.
  failure_count smallint    not null default 0
);

create index if not exists push_subscriptions_user_idx
  on gym.push_subscriptions (user_id);

comment on table gym.push_subscriptions is
  'One row per installed browser that agreed to be nudged.';

-- ----------------------------------------------------------------------------
-- 3. RLS: your own devices, nobody else's.
-- ----------------------------------------------------------------------------
alter table gym.push_subscriptions enable row level security;
alter table gym.push_subscriptions force row level security;

drop policy if exists push_own_select on gym.push_subscriptions;
create policy push_own_select on gym.push_subscriptions
  for select to authenticated using (user_id = auth.uid());

drop policy if exists push_own_insert on gym.push_subscriptions;
create policy push_own_insert on gym.push_subscriptions
  for insert to authenticated with check (user_id = auth.uid());

drop policy if exists push_own_update on gym.push_subscriptions;
create policy push_own_update on gym.push_subscriptions
  for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists push_own_delete on gym.push_subscriptions;
create policy push_own_delete on gym.push_subscriptions
  for delete to authenticated using (user_id = auth.uid());

grant select, insert, update, delete on gym.push_subscriptions to authenticated;

-- ----------------------------------------------------------------------------
-- 4. Who is due a nudge right now.
--
--    SECURITY DEFINER because it deliberately reads across users -- that is the
--    whole job -- so it must never be reachable by a signed-in client. EXECUTE
--    is revoked from everyone and granted only to service_role, which is the
--    key the scheduled sender runs with.
--
--    "Due" means: reminders on, it is their chosen hour in their own timezone,
--    they have not marked today, and they have at least one device to reach.
--
--    SUPERSEDED by 12_smart_nudge.sql, which adds one more condition: not on a
--    weekday you have never trained on. Run that file too -- this body is kept
--    as the original only so this file still stands up on its own.
-- ----------------------------------------------------------------------------
create or replace function gym.due_reminders()
returns table (
  user_id        uuid,
  display_name   text,
  subscription_id uuid,
  endpoint       text,
  p256dh         text,
  auth           text
)
language sql
stable
security definer
set search_path = gym, pg_temp
as $$
  select p.id, p.display_name, s.id, s.endpoint, s.p256dh, s.auth
  from gym.profiles p
  join gym.push_subscriptions s on s.user_id = p.id
  -- Their wall clock, computed once.
  cross join lateral (select now() at time zone p.timezone as local_now) t
  where p.reminder_enabled
    and s.failure_count < 5

    -- A two-hour window rather than an exact hour match. Hosted schedulers run
    -- late -- GitHub Actions routinely by 5-15 minutes, sometimes more -- and an
    -- equality test turns every late run into a silently missed day.
    and extract(hour from t.local_now)::int between p.reminder_hour and p.reminder_hour + 1

    -- ...which is only safe because of this: at most one nudge per device per
    -- local day. The sender can therefore run every half hour without ever
    -- sending twice.
    and (s.last_sent_at is null
         or (s.last_sent_at at time zone p.timezone)::date < t.local_now::date)

    and not exists (
      select 1 from gym.attendance a
      where a.user_id = p.id
        and a.attendance_date = t.local_now::date
    )

    -- ...and not while they have told us they are away. Being nudged about
    -- the gym on holiday, or with flu, is exactly the kind of nagging this
    -- app is trying not to do.
    and not exists (
      select 1 from gym.pauses pz
      where pz.user_id = p.id
        and t.local_now::date between pz.starts_on and pz.ends_on
    );
$$;

revoke all on function gym.due_reminders() from public, anon, authenticated;
grant execute on function gym.due_reminders() to service_role;

-- ----------------------------------------------------------------------------
-- 5. Bookkeeping for the sender, same reasoning: service_role only.
-- ----------------------------------------------------------------------------
create or replace function gym.record_push_result(p_id uuid, p_ok boolean)
returns void
language sql
security definer
set search_path = gym, pg_temp
as $$
  update gym.push_subscriptions
     set last_sent_at  = case when p_ok then now() else last_sent_at end,
         failure_count = case when p_ok then 0 else failure_count + 1 end
   where id = p_id;
$$;

revoke all on function gym.record_push_result(uuid, boolean) from public, anon, authenticated;
grant execute on function gym.record_push_result(uuid, boolean) to service_role;

-- ----------------------------------------------------------------------------
-- 5b. Forget a device the push service says is gone (404/410).
--
--     A definer function rather than a table grant, so the sender needs no
--     direct rights on gym.push_subscriptions at all.
-- ----------------------------------------------------------------------------
create or replace function gym.forget_push(p_id uuid)
returns void
language sql
security definer
set search_path = gym, pg_temp
as $$
  delete from gym.push_subscriptions where id = p_id;
$$;

revoke all on function gym.forget_push(uuid) from public, anon, authenticated;
grant execute on function gym.forget_push(uuid) to service_role;

-- ----------------------------------------------------------------------------
-- 6. Check what landed.
-- ----------------------------------------------------------------------------
select 'push_subscriptions' as object,
       (select count(*) from gym.push_subscriptions)::text as rows;
