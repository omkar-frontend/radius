-- ============================================================================
--  Radius - 13_nudge_kinds.sql
--
--  Turns the one evening nudge into four, chosen by priority:
--
--    break_ending   your declared time off finishes tomorrow.
--    streak_risk    Sunday, one day short, one day left.
--    weekly_recap   Monday, how last week actually went.
--    daily          the original: today is still unmarked.
--
--  WHY THIS DOES NOT MEAN MORE NOTIFICATIONS
--    The one-push-per-device-per-local-day rule from 05 is untouched, and every
--    new kind is pinned to a day that can only come round once a week. So the
--    ceiling is exactly what it was; the priority order decides WHICH message
--    lands on a given evening, never whether one does. That is also why there
--    is no budget table here -- the calendar is the budget.
--
--  HOW TO RUN
--    Paste into the Supabase SQL Editor and Run, then redeploy the backend so
--    scripts/send-reminders.js calls the new function. No 04 re-run: everything
--    here is service_role, which 04 never touches.
--
--  SAFETY
--    Adds one column, two functions. gym.due_reminders() is left in place and
--    untouched, so reverting is just pointing the sender back at it.
-- ============================================================================

do $$
begin
  if to_regclass('gym.push_subscriptions') is null then
    raise exception 'gym.push_subscriptions does not exist. Run 05_push_reminders.sql first.';
  end if;
  if to_regclass('gym.pauses') is null then
    raise exception 'gym.pauses does not exist. Run 07_breaks_and_weekly_streak.sql first.';
  end if;
end $$;

-- What the last push actually said. Not used by any decision -- `last_sent_at`
-- alone still does the gating -- but without it a support question like "why
-- did I get that on Monday" is unanswerable.
alter table gym.push_subscriptions
  add column if not exists last_kind text;

-- ----------------------------------------------------------------------------
-- due_nudges : who is due, and which of the four they should get.
--
-- The gates that apply to EVERY kind live in `candidate`: reminders on, a live
-- device, their chosen hour in their own timezone, nothing sent today. The
-- gates that belong to one kind live in that kind's branch, because they
-- genuinely differ -- a recap is worth sending on a day you already marked, and
-- a break-ending notice is the one thing worth saying WHILE you are paused.
--
-- Copy lives in the sender, not here. This function decides and measures; it
-- does not write sentences.
-- ----------------------------------------------------------------------------
create or replace function gym.due_nudges()
returns table (
  user_id         uuid,
  display_name    text,
  subscription_id uuid,
  endpoint        text,
  p256dh          text,
  auth            text,
  kind            text,
  data            jsonb
)
language sql
stable
security definer
set search_path = gym, pg_temp
as $$
  with candidate as (
    select p.id as uid, p.display_name, p.weekly_goal,
           s.id as sub_id, s.endpoint, s.p256dh, s.auth,
           t.local_now::date                        as today,
           extract(isodow from t.local_now)::int    as dow,
           date_trunc('week', t.local_now)::date    as this_week
    from gym.profiles p
    join gym.push_subscriptions s on s.user_id = p.id
    cross join lateral (select now() at time zone p.timezone as local_now) t
    where p.reminder_enabled
      and s.failure_count < 5
      -- Two-hour window; hosted schedulers run late. See 05 for the full note.
      and extract(hour from t.local_now)::int between p.reminder_hour and p.reminder_hour + 1
      -- At most one push per device per local day. This is the whole budget.
      and (s.last_sent_at is null
           or (s.last_sent_at at time zone p.timezone)::date < t.local_now::date)
  ),
  facts as (
    select c.*,
      exists (select 1 from gym.attendance a
               where a.user_id = c.uid and a.attendance_date = c.today)     as marked_today,
      exists (select 1 from gym.pauses z
               where z.user_id = c.uid
                 and c.today between z.starts_on and z.ends_on)             as paused_today,
      -- The last day of a break that finishes tomorrow.
      exists (select 1 from gym.pauses z
               where z.user_id = c.uid and z.ends_on = c.today + 1)         as break_ends_tomorrow,

      -- Distinct DAYS, matching how the streak is judged in 02_functions.sql.
      (select count(distinct a.attendance_date)::int from gym.attendance a
        where a.user_id = c.uid
          and a.attendance_date between c.this_week and c.today)            as week_days,
      (select count(distinct a.attendance_date)::int from gym.attendance a
        where a.user_id = c.uid
          and a.attendance_date between c.this_week - 7 and c.this_week - 1) as last_week_days,

      (select count(*)::int from gym.attendance a where a.user_id = c.uid)  as total_visits,
      (select max(a.attendance_date) from gym.attendance a
        where a.user_id = c.uid)                                            as last_visit,
      -- The smart-nudge weekday test from 12, which applies to `daily` only.
      (select count(*)::int from gym.attendance a
        where a.user_id = c.uid
          and extract(isodow from a.attendance_date) = c.dow)               as on_this_weekday,

      -- Declared days off in each week, so the goal can be reduced to the days
      -- the week actually offered -- the same rule the streak uses.
      (select count(*)::int from (
         select distinct g::date as d from gym.pauses z
         cross join lateral generate_series(z.starts_on, z.ends_on, interval '1 day') g
         where z.user_id = c.uid) x
        where x.d between c.this_week and c.this_week + 6)                  as paused_this_week,
      (select count(*)::int from (
         select distinct g::date as d from gym.pauses z
         cross join lateral generate_series(z.starts_on, z.ends_on, interval '1 day') g
         where z.user_id = c.uid) x
        where x.d between c.this_week - 7 and c.this_week - 1)              as paused_last_week
    from candidate c
  ),
  scored as (
    select f.*,
           least(f.weekly_goal, 7 - f.paused_this_week) as need_now,
           least(f.weekly_goal, 7 - f.paused_last_week) as need_last
    from facts f
  ),
  chosen as (
    select s.*,
      case
        -- 1. Rare, time-critical, and the only one worth saying mid-break.
        when s.break_ends_tomorrow then 'break_ending'

        -- 2. Sunday is the last day of a Monday-first week. Sent only when ONE
        --    more day would close the gap: "you need three more" on a Sunday is
        --    not a nudge, it is a verdict.
        when s.dow = 7 and not s.marked_today and not s.paused_today
             and s.week_days + 1 = s.need_now                then 'streak_risk'

        -- 3. Monday, looking back. Dormant accounts are excluded -- a weekly
        --    "0 of 5" to someone who stopped two months ago is not a summary,
        --    it is nagging.
        when s.dow = 1 and s.total_visits > 0
             and s.last_visit >= s.today - 14                then 'weekly_recap'

        -- 4. The original.
        when not s.marked_today and not s.paused_today
             and (s.total_visits < 20 or s.on_this_weekday >= 3) then 'daily'
      end as kind
    from scored s
  )
  -- Every column qualified, deliberately: display_name, endpoint, kind and the
  -- rest are also RETURNS TABLE output names, and an unqualified reference to
  -- one is ambiguous between the output parameter and the column.
  select ch.uid, ch.display_name, ch.sub_id, ch.endpoint, ch.p256dh, ch.auth, ch.kind,
         case ch.kind
           when 'streak_risk'  then jsonb_build_object('have', ch.week_days, 'need', ch.need_now)
           when 'weekly_recap' then jsonb_build_object(
                                      'days', ch.last_week_days, 'goal', ch.need_last,
                                      'met',  ch.last_week_days >= ch.need_last)
           else '{}'::jsonb
         end
  from chosen ch
  where ch.kind is not null;
$$;

-- ----------------------------------------------------------------------------
-- record_nudge : same bookkeeping as record_push_result, plus what was said.
--
-- A new name rather than an extra argument on the old one: an overload would
-- leave two candidates for PostgREST to choose between, and the old function
-- stays reachable for a rollback.
-- ----------------------------------------------------------------------------
create or replace function gym.record_nudge(p_id uuid, p_ok boolean, p_kind text)
returns void
language sql
security definer
set search_path = gym, pg_temp
as $$
  update gym.push_subscriptions
     set last_sent_at  = case when p_ok then now() else last_sent_at end,
         last_kind     = case when p_ok then p_kind else last_kind end,
         failure_count = case when p_ok then 0 else failure_count + 1 end
   where id = p_id;
$$;

revoke all on function gym.due_nudges() from public, anon, authenticated;
revoke all on function gym.record_nudge(uuid, boolean, text) from public, anon, authenticated;
grant execute on function gym.due_nudges() to service_role;
grant execute on function gym.record_nudge(uuid, boolean, text) to service_role;

notify pgrst, 'reload schema';

-- ----------------------------------------------------------------------------
-- Check what landed. Empty is the normal answer outside anyone's nudge hour.
-- ----------------------------------------------------------------------------
select n.kind, count(*) as devices
from gym.due_nudges() n
group by n.kind;
