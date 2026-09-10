import * as React from 'react';
import { Link } from 'react-router-dom';
import { Crosshair, Flame, Info, MapPin, RefreshCw, Trophy } from 'lucide-react';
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
import type { Gym, Stats } from '@/lib/types';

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
  const { fix, error: geoError, loading: geoLoading, settling, retry } = useGeolocation(true);

  const [gyms, setGyms] = React.useState<Gym[] | null>(null);
  const [stats, setStats] = React.useState<Stats | null>(null);
  const [calendar, setCalendar] = React.useState<{ attendance_date: string; gym_name: string; accent: string }[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [celebrate, setCelebrate] = React.useState(false);

  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;

  const load = React.useCallback(async () => {
    try {
      const [g, s, c] = await Promise.all([
        api.gyms.list(),
        api.attendance.stats(),
        api.attendance.calendar(year, month),
      ]);
      setGyms(g.gyms);
      setStats(s.stats);
      setCalendar(c.days);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not load your garden.');
      setGyms((prev) => prev ?? []);
    }
  }, [year, month]);

  React.useEffect(() => { void load(); }, [load]);

  /**
   * The live distance readout is computed right here in the browser with the
   * same formula the database uses — it keeps the ring smooth without hammering
   * the API. The server still recomputes it on check-in; that verdict is final.
   */
  const nearest = React.useMemo(() => {
    if (!fix || !gyms?.length) return null;
    const active = gyms.filter((g) => g.is_active);
    if (!active.length) return null;

    return active
      .map((gym) => ({
        gym,
        distance: haversineMeters(fix.latitude, fix.longitude, gym.latitude, gym.longitude),
      }))
      .sort((a, b) => a.distance - b.distance)[0];
  }, [fix, gyms]);

  const alreadyToday = stats?.checked_in_today ?? false;
  const inRange = !!nearest && nearest.distance <= nearest.gym.radius_meters;

  const orbState: OrbState = busy
    ? 'busy'
    : alreadyToday ? 'done'
    : geoError ? 'blocked'
    : gyms && gyms.filter((g) => g.is_active).length === 0 ? 'no-gyms'
    // `settling` keeps the first coarse fix from announcing that you are far
    // away, or letting you tap while the reading is still swinging about.
    : !fix || geoLoading || settling ? 'locating'
    : inRange ? 'ready'
    : 'far';

  const handleCheckIn = async () => {
    if (!fix || busy) return;
    setBusy(true);
    try {
      const result = await api.attendance.checkIn({
        latitude: fix.latitude,
        longitude: fix.longitude,
        accuracy: Math.round(fix.accuracy),
      });

      if (result.status === 'checked_in') {
        setCelebrate(true);
        window.setTimeout(() => setCelebrate(false), 3200);
        toast.success(`Marked at ${result.gym_name} 🌻`, {
          description: `${formatDistance(result.distance_meters)} from the centre.`,
        });
        await load();
      } else if (result.status === 'already_checked_in') {
        toast('Today is already marked 🌿');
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
      setBusy(false);
    }
  };

  const line = GREETINGS[now.getDate() % GREETINGS.length];
  const accuracyTooLoose =
    fix && nearest && fix.accuracy > nearest.gym.radius_meters * 1.5;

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
            distance={nearest?.distance ?? null}
            radius={nearest?.gym.radius_meters ?? null}
            accuracy={fix?.accuracy ?? null}
            gymName={nearest?.gym.name ?? null}
            onCheckIn={handleCheckIn}
          />

          <div className="flex flex-wrap items-center justify-center gap-2">
            {fix && !alreadyToday && (
              <Badge variant="outline" className="gap-1.5">
                <Crosshair className="size-3" />
                accurate to ±{formatDistance(fix.accuracy)}
              </Badge>
            )}
            {nearest && (
              <Badge variant="secondary" className="gap-1.5">
                <MapPin className="size-3" />
                {nearest.gym.name} · fence {formatDistance(nearest.gym.radius_meters)}
              </Badge>
            )}
            {geoError && !alreadyToday && (
              <Button variant="outline" size="sm" onClick={retry}>
                <RefreshCw /> Try location again
              </Button>
            )}
          </div>

          {geoError && !alreadyToday && (
            <p className="max-w-sm text-center text-sm text-pretty text-muted-foreground">{geoError}</p>
          )}

          {orbState === 'no-gyms' && (
            <Button asChild size="lg">
              <Link to="/places"><MapPin /> Pin my gym</Link>
            </Button>
          )}

          {accuracyTooLoose && !alreadyToday && (
            <p className="mx-auto flex max-w-md gap-2 rounded-2xl bg-butter/25 px-4 py-3 text-sm text-pretty">
              <Info className="mt-0.5 size-4 shrink-0" />
              <span>
                Your phone is only sure to ±{formatDistance(fix!.accuracy)}, but this fence is{' '}
                {formatDistance(nearest!.gym.radius_meters)} wide. Wait a few seconds by a window,
                or widen the fence in <Link to="/places" className="font-bold underline">Places</Link>.
              </span>
            </p>
          )}
        </section>

        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {stats ? (
            <>
              <Stat icon={<Flame className="size-4" />} label="Current streak" value={stats.current_streak} unit="days" tone="peach" />
              <Stat icon={<Trophy className="size-4" />} label="Best ever" value={stats.longest_streak} unit="days" tone="butter" />
              <Stat label="This month" value={stats.this_month} unit="visits" tone="sage" />
              <Stat label="All time" value={stats.total_days} unit="visits" tone="lavender" />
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
