import * as React from 'react';
import { Link } from 'react-router-dom';
import { Crosshair, Flame, Info, Loader2, MapPin, RefreshCw, Share2, Trophy } from 'lucide-react';
import { toast } from 'sonner';
import { CheckInOrb, type OrbState } from '@/components/art/check-in-orb';
import { MonthDots } from '@/components/art/month-dots';
import { Petals } from '@/components/art/petals';
import { StreakGarden } from '@/components/art/streak-garden';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/context/auth';
import { formatDistance, haversineMeters, useGeolocation } from '@/hooks/use-geolocation';
import { api, ApiError } from '@/lib/api';
import { renderShareCard, shareOrSave } from '@/lib/share-card';
import { cn } from '@/lib/utils';
import type { CalendarDay, Gym, Stats, TodayVisit } from '@/lib/types';

const GREETINGS = [
  'The day is yours.',
  'Small moves, every day.',
  'No rush. Just show up.',
  'Your body remembers.',
  'One good hour is plenty.',
];

function greeting(hour: number) {
  if (hour < 5) return 'Still up';
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  if (hour < 21) return 'Good evening';
  return 'Good night';
}

export function TodayPage() {
  const { profile } = useAuth();
  const { fix, error: geoError, denied, loading: geoLoading, settling, retry, confirm } = useGeolocation(true);

  const [gyms, setGyms] = React.useState<Gym[] | null>(null);
  const [stats, setStats] = React.useState<Stats | null>(null);
  const [calendar, setCalendar] = React.useState<CalendarDay[]>([]);
  // Which places today already holds. A day can hold one per place, so this is
  // a list rather than a boolean - it is what turns the orb from "done" back
  // to "ready" when you walk into the second place of the day.
  const [visits, setVisits] = React.useState<TodayVisit[]>([]);
  const [busy, setBusy] = React.useState<'confirming' | 'marking' | null>(null);
  const [celebrate, setCelebrate] = React.useState(false);
  const [sharing, setSharing] = React.useState(false);

  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;

  const load = React.useCallback(async () => {
    try {
      const [g, s, c, t] = await Promise.all([
        api.gyms.list(),
        api.attendance.stats(),
        api.attendance.calendar(year, month),
        api.attendance.today(),
      ]);
      setGyms(g.gyms);
      setStats(s.stats);
      setCalendar(c.days);
      setVisits(t.visits);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not load your garden.');
      setGyms((prev) => prev ?? []);
    }
  }, [year, month]);

  React.useEffect(() => { void load(); }, [load]);

  const activeGyms = React.useMemo(() => gyms?.filter((g) => g.is_active) ?? [], [gyms]);
  const markedIds = React.useMemo(() => new Set(visits.map((v) => v.gym_id)), [visits]);

  /**
   * Every active place, nearest first, tagged with whether it is already done.
   *
   * The live distance is computed right here in the browser with the same
   * formula the database uses - it keeps the ring smooth without hammering the
   * API. The server still recomputes it on check-in; that verdict is final.
   */
  const scored = React.useMemo(() => {
    if (!fix) return [];
    return activeGyms
      .map((gym) => ({
        gym,
        distance: haversineMeters(fix.latitude, fix.longitude, gym.latitude, gym.longitude),
        done: markedIds.has(gym.id),
      }))
      .sort((a, b) => a.distance - b.distance);
  }, [fix, activeGyms, markedIds]);

  /**
   * The place the orb is aiming at: the nearest one still unmarked, in range or
   * not. Deliberately NOT simply the nearest place - standing at badminton in
   * the evening should offer badminton, even if this morning's gym happens to
   * be a few metres closer.
   */
  const target = scored.find((c) => !c.done && c.distance <= c.gym.radius_meters)
    ?? scored.find((c) => !c.done)
    ?? null;

  /** Standing inside a fence that is already marked, with nothing left to mark. */
  const hereDone = scored.find((c) => c.done && c.distance <= c.gym.radius_meters) ?? null;
  const allDone = activeGyms.length > 0 && scored.length > 0 && scored.every((c) => c.done);
  const readyNow = !!target && target.distance <= target.gym.radius_meters;

  const orbState: OrbState = busy === 'confirming'
    ? 'confirming'
    : busy ? 'busy'
    : !gyms ? 'locating'
    : activeGyms.length === 0 ? 'no-gyms'
    // Every place done is the only remaining unconditional "done" - being done
    // at one place says nothing about the others.
    : allDone ? 'done'
    : geoError ? (denied ? 'blocked' : 'lost')
    // `settling` keeps the first coarse fix from announcing that you are far
    // away, or letting you tap while the reading is still swinging about.
    : !fix || geoLoading || settling ? 'locating'
    : readyNow ? 'ready'
    : hereDone ? 'done'
    : 'far';

  /** Whichever place the orb's numbers should describe. */
  const focus = orbState === 'done' ? (hereDone ?? scored.find((c) => c.done) ?? null) : target;
  const pending = scored.filter((c) => !c.done).length;

  const handleCheckIn = async () => {
    if (!fix || busy || !target) return;
    setBusy('confirming');
    try {
      const here = await confirm();
      if (!here) {
        toast.error('Couldn’t confirm where you are, try again.');
        return;
      }

      // A fresh reading can say you have left since the orb said you were here.
      const away = haversineMeters(
        here.latitude, here.longitude, target.gym.latitude, target.gym.longitude,
      );
      if (away > target.gym.radius_meters) {
        toast.error(`Still ${formatDistance(away)} away`, {
          description: `${target.gym.name} counts within ${formatDistance(target.gym.radius_meters)}.`,
        });
        return;
      }

      setBusy('marking');
      const result = await api.attendance.checkIn({
        latitude: here.latitude,
        longitude: here.longitude,
        accuracy: Math.round(here.accuracy),
        // Name the place rather than letting the server pick again. The screen
        // has already promised one, and a GPS reading that drifts between the
        // render and the tap must not quietly mark a different place.
        gymId: target.gym.id,
      });

      if (result.status === 'checked_in') {
        setCelebrate(true);
        window.setTimeout(() => setCelebrate(false), 3200);
        toast.success(
          result.visits_today > 1
            ? `${ordinal(result.visits_today)} place today - ${result.gym_name} 🌻`
            : `Marked at ${result.gym_name} 🌻`,
          {
            description: result.places_remaining > 0
              ? `${formatDistance(result.distance_meters)} from the centre · ${result.places_remaining} more place${result.places_remaining > 1 ? 's' : ''} still open today.`
              : `${formatDistance(result.distance_meters)} from the centre.`,
          },
        );
        await load();
      } else if (result.status === 'already_checked_in') {
        toast(`${result.gym_name ?? 'That place'} is already marked today 🌿`);
        await load();
      } else if (result.status === 'too_far') {
        toast.error(`Still ${formatDistance(result.distance_meters)} away`, {
          description: `${result.gym_name} counts within ${formatDistance(result.radius_meters)}.`,
        });
      } else {
        toast('Pin a place first, then come back.');
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'The check-in did not go through.');
    } finally {
      setBusy(null);
    }
  };

  const share = async () => {
    if (!stats || sharing) return;
    setSharing(true);
    try {
      const blob = await renderShareCard({
        displayName: profile?.display_name ?? '',
        streak: stats.current_streak,
        streakWeeks: stats.current_streak_weeks,
        totalDays: stats.total_days,
        thisMonth: stats.this_month,
        year, month,
        days: calendar,
      });
      const how = await shareOrSave(blob, `radius-${year}-${String(month).padStart(2, '0')}.png`);
      if (how === 'saved') toast.success('Card saved to your downloads 🌻');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not draw the card.');
    } finally {
      setSharing(false);
    }
  };

  const line = GREETINGS[now.getDate() % GREETINGS.length];
  const accuracyTooLoose =
    fix && focus && !focus.done && fix.accuracy > focus.gym.radius_meters * 1.5;

  return (
    <>
      <Petals active={celebrate} />

      <div className="space-y-8">
        <header className="animate-rise space-y-1 text-center">
          <p className="text-sm font-bold tracking-wide text-muted-foreground uppercase">
            {now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}
          </p>
          <h1 className="font-display text-4xl font-bold text-balance sm:text-5xl">
            {greeting(now.getHours())}, {profile?.display_name?.split(' ')[0] ?? 'friend'}.
          </h1>
          <p className="text-muted-foreground">{line}</p>
        </header>

        <section className="animate-rise flex flex-col items-center gap-5" style={{ animationDelay: '0.06s' }}>
          <CheckInOrb
            state={orbState}
            distance={focus?.distance ?? null}
            radius={focus?.gym.radius_meters ?? null}
            accuracy={fix?.accuracy ?? null}
            gymName={focus?.gym.name ?? null}
            // Lets the orb say "1 more place open today" instead of a flat
            // "see you tomorrow" on a day that is only half done.
            pending={pending}
            onCheckIn={handleCheckIn}
          />

          {/* Where the day stands, place by place. The whole point of the
              multi-place model is visible here: gym ✓, badminton still open. */}
          {activeGyms.length > 1 && (
            <PlaceStrip scored={scored} visits={visits} activeGyms={activeGyms} />
          )}

          {stats && <WeekBar stats={stats} />}

          <div className="flex flex-wrap items-center justify-center gap-2">
            {fix && !allDone && (
              <Badge variant="outline" className="gap-1.5">
                <Crosshair className="size-3" />
                accurate to ±{formatDistance(fix.accuracy)}
              </Badge>
            )}
            {focus && (
              <Badge variant="secondary" className="gap-1.5">
                <MapPin className="size-3" />
                {focus.gym.name} · fence {formatDistance(focus.gym.radius_meters)}
              </Badge>
            )}
            {geoError && !allDone && (
              <Button variant="outline" size="sm" onClick={retry}>
                <RefreshCw /> Try location again
              </Button>
            )}
          </div>

          {geoError && !allDone && (
            <p className="max-w-sm text-center text-sm text-pretty text-muted-foreground">{geoError}</p>
          )}

          {orbState === 'no-gyms' && (
            <Button asChild size="lg">
              <Link to="/places"><MapPin /> Pin my gym</Link>
            </Button>
          )}

          {accuracyTooLoose && (
            <p className="mx-auto flex max-w-md gap-2 rounded-2xl bg-butter/25 px-4 py-3 text-sm text-pretty">
              <Info className="mt-0.5 size-4 shrink-0" />
              <span>
                Your phone is only sure to ±{formatDistance(fix!.accuracy)}, but {focus!.gym.name}'s
                fence is {formatDistance(focus!.gym.radius_meters)} wide. Wait a few seconds by a
                window, or widen the fence in <Link to="/places" className="font-bold underline">Places</Link>.
              </span>
            </p>
          )}
        </section>

        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {stats ? (
            <>
              {/* Every tile counts DAYS, and adds "· N visits" only when the
                  two numbers actually differ - so a one-place user never sees
                  the same number written twice. */}
              <Stat
                icon={<Flame className="size-4" />}
                label="Current streak"
                value={stats.current_streak}
                unit={withVisits(stats.current_streak, stats.current_streak_visits)}
                tone="peach"
              />
              <Stat
                icon={<Trophy className="size-4" />}
                label="Best ever"
                value={stats.longest_streak}
                unit={stats.longest_streak_weeks > 1
                  ? `days · ${stats.longest_streak_weeks} weeks`
                  : withVisits(stats.longest_streak, stats.longest_streak_visits)}
                tone="butter"
              />
              <Stat
                label="This month"
                value={stats.this_month}
                unit={withVisits(stats.this_month, stats.this_month_visits)}
                tone="sage"
              />
              <Stat
                label="All time"
                value={stats.total_days}
                unit={withVisits(stats.total_days, stats.total_visits)}
                tone="lavender"
              />
            </>
          ) : (
            Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-28" />)
          )}
        </section>

        <section className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
          <Card>
            <CardHeader>
              <CardTitle className="font-display">Your little garden</CardTitle>
              <CardDescription>One sprout for every day of the streak you're on.</CardDescription>
            </CardHeader>
            <StreakGarden streak={stats?.current_streak ?? 0} className="min-h-14" />

            <Button
              variant="outline"
              size="sm"
              className="w-fit"
              disabled={!stats || sharing}
              onClick={() => void share()}
            >
              {sharing ? <Loader2 className="animate-spin" /> : <Share2 />}
              {sharing ? 'Drawing…' : 'Share this'}
            </Button>
            {stats?.last_visit && (
              <p className="text-xs font-semibold text-muted-foreground">
                Last visit {new Date(`${stats.last_visit}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
              </p>
            )}
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="font-display">
                {now.toLocaleDateString(undefined, { month: 'long' })}
              </CardTitle>
              <CardDescription>{calendar.length} of {new Date(year, month, 0).getDate()} days lit up.</CardDescription>
            </CardHeader>
            <MonthDots year={year} month={month} days={calendar} />
          </Card>
        </section>
      </div>
    </>
  );
}

/**
 * Where this week stands against the goal.
 *
 * The streak is shown in days but judged a week at a time, and that rule is
 * invisible unless the app says it out loud - otherwise "current streak: 12"
 * gives you no idea whether skipping today costs anything. Seven pips, one per
 * weekday, filled as far as you have got.
 */
function WeekBar({ stats }: { stats: Stats }) {
  if (stats.paused_today) {
    return (
      <p className="flex items-center gap-2 rounded-full bg-sage/25 px-4 py-1.5 text-xs font-bold">
        🌙 You’re on a break - this week doesn’t count. Your streak is safe.
      </p>
    );
  }

  const { this_week: done, weekly_goal: goal, this_week_remaining: left } = stats;
  const safe = left === 0;

  return (
    <div className="flex flex-col items-center gap-1.5">
      <div className="flex items-center gap-1" aria-hidden>
        {Array.from({ length: 7 }, (_, i) => (
          <span
            key={i}
            className={cn(
              'h-1.5 rounded-full transition-all duration-500',
              // The pips past the goal are narrower: they are bonus days, not
              // part of the target.
              i < goal ? 'w-5' : 'w-2.5',
              i < done
                ? 'bg-primary'
                : i < goal ? 'bg-muted-foreground/30' : 'bg-muted-foreground/15',
            )}
          />
        ))}
      </div>
      <p className="text-xs font-bold text-muted-foreground">
        {safe
          ? done > goal
            ? `${done} days this week - ${done - goal} past your goal 🌻`
            : `${done} of ${goal} this week - this week is safe 🌻`
          : `${done} of ${goal} this week · ${left} to go`}
      </p>
    </div>
  );
}

/**
 * The small line under a stat: always days, plus the visit count when a
 * multi-place day has made the two diverge.
 */
function withVisits(days: number, visits: number) {
  return visits > days ? `days · ${visits} visits` : 'days';
}

function ordinal(n: number) {
  const suffix = n % 100 >= 11 && n % 100 <= 13 ? 'th'
    : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th';
  return `${n}${suffix}`;
}

/**
 * One pill per pinned place, showing where the day stands.
 *
 * Only rendered when there is more than one place - with a single gym it would
 * just repeat what the orb already says.
 *
 * `scored` is empty until the first GPS fix arrives, so the pills fall back to
 * the visit list alone: still accurate about what is done, just without the
 * distances yet.
 */
function PlaceStrip({
  scored, visits, activeGyms,
}: {
  scored: { gym: Gym; distance: number; done: boolean }[];
  visits: TodayVisit[];
  activeGyms: Gym[];
}) {
  const visitByGym = React.useMemo(
    () => new Map(visits.map((v) => [v.gym_id, v])),
    [visits],
  );

  const rows = scored.length
    ? scored
    : activeGyms.map((gym) => ({ gym, distance: Number.NaN, done: visitByGym.has(gym.id) }));

  return (
    <div className="flex flex-wrap items-center justify-center gap-2">
      {rows.map(({ gym, distance, done }) => {
        const visit = visitByGym.get(gym.id);
        const inRange = Number.isFinite(distance) && distance <= gym.radius_meters;

        return (
          <span
            key={gym.id}
            className={cn(
              'flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold transition-all',
              done ? 'shadow-sm' : 'border border-dashed border-border/70 text-muted-foreground',
            )}
            style={done
              ? { background: `color-mix(in oklab, var(--${gym.accent}) 45%, var(--card))` }
              : undefined}
          >
            <span className="leading-none">{done ? '🌻' : inRange ? '📍' : '·'}</span>
            {gym.name}
            <span className="font-semibold opacity-70">
              {done && visit
                ? new Date(visit.checked_in_at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
                : done ? 'done'
                : inRange ? 'you’re here'
                : Number.isFinite(distance) ? formatDistance(distance)
                : 'not yet'}
            </span>
          </span>
        );
      })}
    </div>
  );
}

function Stat({
  icon, label, value, unit, tone,
}: { icon?: React.ReactNode; label: string; value: number; unit: string; tone: string }) {
  return (
    <div
      className="card-soft animate-rise rounded-lg p-5"
      style={{ background: `color-mix(in oklab, var(--${tone}) 16%, var(--card))` }}
    >
      <p className="flex items-center gap-1.5 text-xs font-bold tracking-wide text-muted-foreground uppercase">
        {icon}{label}
      </p>
      <p className="font-display mt-1.5 text-4xl leading-none font-bold">{value}</p>
      <p className="mt-1 text-xs font-semibold text-muted-foreground">{unit}</p>
    </div>
  );
}
