-- ============================================================================
--  Radius - 12_smart_nudge.sql
--
--  Teaches the evening nudge which days are actually yours.
--
--  Until now due_reminders() nudged on ANY unmarked day. If you have never
--  trained on a Sunday in eight months it still pinged you every Sunday, for
--  ever -- a reminder you learn to ignore, which quietly kills it for the days
--  that matter. The data to know better has been sitting in gym.attendance the
--  whole time and is already drawn on the Year screen as `by_weekday`.
--
--  HOW TO RUN
--    Paste this file into the Supabase SQL Editor and Run. No follow-up needed:
--    due_reminders() is granted to service_role only, which 04 never touches,
--    and CREATE OR REPLACE keeps the existing grant either way.
--
--  SAFETY
--    Replaces one function. Touches no table, no row, no policy, and removes
--    no reminder that a new account would have received. Re-running changes
--    nothing.
-- ============================================================================

do $$
begin
  if to_regclass('gym.push_subscriptions') is null then
    raise exception 'gym.push_subscriptions does not exist. Run 05_push_reminders.sql first.';
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- due_reminders : who is due a nudge right now.
--
-- Everything from 05_push_reminders.sql, plus one condition -- the weekday
-- test at the bottom. The rest is unchanged and re-stated here rather than
-- patched, because a function is replaced whole.
--
-- The two numbers, and why they are what they are:
--
--   20 visits  before the app is allowed to have an opinion at all. A brand-new
--              account has zero visits on EVERY weekday, so a bare "only on
--              days you go" rule would silence the reminder completely for the
--              person who most needs it. Below this floor, nudge every day.
--
--    3 visits  on this weekday for it to count as one of yours. Deliberately
--              low: one genuine Saturday habit should not be written off as
--              noise, and the cost of a wrong YES (one nudge you did not need)
--              is far smaller than a wrong NO (silence on a day you meant to
--              go).
--
-- It self-corrects. Start going on Sundays and the third Sunday switches the
-- nudge on by itself; stop going for long enough and it fades out again. That
-- is the point: nothing to configure, same as the day marking itself.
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
  -- Their history, in one pass rather than two correlated subqueries. Must come
  -- after `t`: it reads local_now to know which weekday "today" is.
  cross join lateral (
    select count(*)::int as total,
           count(*) filter (
             where extract(isodow from a.attendance_date) = extract(isodow from t.local_now)
           )::int as on_this_weekday
    from gym.attendance a
    where a.user_id = p.id
  ) h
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
    )

    -- ...and not on a weekday that has never been one of yours. See the note
    -- above for the two thresholds.
    and (h.total < 20 or h.on_this_weekday >= 3);
$$;

-- CREATE OR REPLACE keeps the existing ACL, but re-stated so this file alone
-- leaves a working sender on a database where 05 was never run in full.
revoke all on function gym.due_reminders() from public, anon, authenticated;
grant execute on function gym.due_reminders() to service_role;

notify pgrst, 'reload schema';

-- ----------------------------------------------------------------------------
-- Check what landed: which weekdays would now be nudgeable, per person.
-- ----------------------------------------------------------------------------
select p.display_name,
       (select count(*) from gym.attendance a where a.user_id = p.id) as total_visits,
       jsonb_object_agg(d.dow::text, d.visits order by d.dow) as visits_by_weekday
from gym.profiles p
cross join lateral (
  select s.dow,
         (select count(*) from gym.attendance a
          where a.user_id = p.id
            and extract(isodow from a.attendance_date) = s.dow) as visits
  from generate_series(1, 7) as s(dow)
) d
group by p.id, p.display_name;
