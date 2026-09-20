import * as React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { toast } from 'sonner';
import { YearHeatmap } from '@/components/art/year-heatmap';
import { GapsCard } from '@/components/gaps-card';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { api, ApiError } from '@/lib/api';
import type { Rhythm, YearDay } from '@/lib/types';

/**
 * Recharts is ~330 kB and this screen is the only place it is used, so both
 * chart-bearing pieces are fetched when someone opens their year rather than
 * on first paint. They share one chunk -- importing either eagerly would pull
 * the whole library back into the entry bundle.
 */
const RhythmChart = React.lazy(() =>
  import('@/components/art/rhythm-chart').then((m) => ({ default: m.RhythmChart })),
);

const MoodCard = React.lazy(() =>
  import('@/components/mood-card').then((m) => ({ default: m.MoodCard })),
);

const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** "7 AM", in whatever the reader's locale calls that. */
function hourLabel(h: number) {
  return new Date(2000, 0, 1, h).toLocaleTimeString(undefined, { hour: 'numeric' });
}

/** The short form for an axis, where "7 AM" twenty-four times would be a wall. */
function shortHour(h: number) {
  if (h === 0) return '12a';
  if (h === 12) return '12p';
  return h < 12 ? `${h}a` : `${h - 12}p`;
}

/**
 * The sentence the histogram is there to support.
 *
 * Only said once there is enough to say it about - a "you are a 7am person"
 * drawn from four visits is the app inventing a personality for you.
 */
function rhythmLine(r: Rhythm): string | null {
  if (r.typical_hour == null || r.total_visits < 8) return null;
  const h = r.typical_hour;
  const when =
    h < 5 ? 'a small-hours' :
    h < 9 ? 'an early-morning' :
    h < 12 ? 'a late-morning' :
    h < 15 ? 'a lunchtime' :
    h < 18 ? 'an afternoon' :
    h < 21 ? 'an evening' : 'a night';
  const day = r.typical_weekday != null ? DOW[r.typical_weekday - 1] : null;
  return `You're ${when} person - usually ${hourLabel(h)}${day ? `, most often on ${day}` : ''}.`;
}

export function YearPage() {
  const thisYear = new Date().getFullYear();
  const [year, setYear] = React.useState(thisYear);
  /*
   * The year travels WITH its data rather than beside it. Holding the days
   * alone would mean clearing them to null on every year change to get the
   * skeleton back - a second render pass, and a window in which last year's
   * squares are on screen under this year's heading.
   */
  const [loaded, setLoaded] = React.useState<{ year: number; days: YearDay[] } | null>(null);
  const [rhythm, setRhythm] = React.useState<Rhythm | null>(null);
  const days = loaded?.year === year ? loaded.days : null;

  // The rhythm covers all of time, so it is fetched once; the heatmap is
  // per-year and refetches as you page through.
  React.useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const { rhythm: r } = await api.attendance.rhythm();
        if (live) setRhythm(r);
      } catch (err) {
        toast.error(err instanceof ApiError ? err.message : 'Could not read your rhythm.');
      }
    })();
    return () => { live = false; };
  }, []);

  React.useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const { days } = await api.attendance.year(year);
        if (live) setLoaded({ year, days });
      } catch (err) {
        toast.error(err instanceof ApiError ? err.message : 'Could not open that year.');
        if (live) setLoaded({ year, days: [] });
      }
    })();
    return () => { live = false; };
  }, [year]);

  // Paging stops where the history does, so you cannot wander into empty years.
  const firstYear = rhythm?.first_visit
    ? new Date(`${rhythm.first_visit}T12:00:00`).getFullYear()
    : thisYear;

  const litDays = days?.length ?? 0;
  const totalVisits = days?.reduce((n, d) => n + d.visit_count, 0) ?? 0;
  const daysInYear = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 366 : 365;
  const line = rhythm ? rhythmLine(rhythm) : null;

  return (
    <div className="space-y-7">
      <header className="animate-rise flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl font-bold">Your year</h1>
          <p className="mt-1 text-muted-foreground text-pretty">
            Every day of {year}, and the shape of when you actually turn up.
          </p>
        </div>

        <div className="flex items-center gap-1">
          <Button
            variant="outline" size="icon" aria-label={`Go to ${year - 1}`}
            disabled={year <= firstYear} onClick={() => setYear((y) => y - 1)}
          >
            <ChevronLeft />
          </Button>
          <span className="font-display w-16 text-center text-xl font-bold tabular-nums">{year}</span>
          <Button
            variant="outline" size="icon" aria-label={`Go to ${year + 1}`}
            disabled={year >= thisYear} onClick={() => setYear((y) => y + 1)}
          >
            <ChevronRight />
          </Button>
        </div>
      </header>

      <Card className="animate-rise">
        <CardHeader>
          <CardTitle className="font-display">{litDays} days lit up</CardTitle>
          <CardDescription>
            {litDays === 0
              ? `Nothing logged in ${year} yet.`
              : `${litDays} of ${daysInYear} days${totalVisits > litDays ? ` · ${totalVisits} visits` : ''}.`}
          </CardDescription>
        </CardHeader>

        {days === null
          ? <Skeleton className="h-32 w-full rounded-xl" />
          : <YearHeatmap year={year} days={days} />}
      </Card>

      <GapsCard />

      <Card className="animate-rise" style={{ animationDelay: '0.05s' }}>
        <CardHeader>
          <CardTitle className="font-display">Time of day</CardTitle>
          <CardDescription className="text-pretty">
            {line ?? 'A few more visits and this will have something to say.'}
          </CardDescription>
        </CardHeader>

        {rhythm === null ? (
          <Skeleton className="h-28 w-full rounded-xl" />
        ) : (
          <React.Suspense fallback={<Skeleton className="h-28 w-full rounded-xl" />}>
            <RhythmChart
              accent="peach"
              data={rhythm.by_hour.map(({ hour, visits }) => ({
                // Only every third hour is ticked; 24 labels on a phone is a
                // smear. The tooltip keeps all of them reachable.
                tick: hour % 3 === 0 ? shortHour(hour) : '',
                label: hourLabel(hour),
                value: visits,
                emphasis: hour === rhythm.typical_hour,
              }))}
            />
          </React.Suspense>
        )}
      </Card>

      <Card className="animate-rise" style={{ animationDelay: '0.1s' }}>
        <CardHeader>
          <CardTitle className="font-display">Days of the week</CardTitle>
          <CardDescription>Which days carry the habit, all time.</CardDescription>
        </CardHeader>

        {rhythm === null ? (
          <Skeleton className="h-28 w-full rounded-xl" />
        ) : (
          <React.Suspense fallback={<Skeleton className="h-28 w-full rounded-xl" />}>
            <RhythmChart
              accent="sage"
              data={rhythm.by_weekday.map(({ dow, visits }) => ({
                tick: DOW[dow - 1],
                label: DOW[dow - 1],
                value: visits,
                emphasis: dow === rhythm.typical_weekday,
              }))}
            />
          </React.Suspense>
        )}
      </Card>

      <React.Suspense fallback={<Skeleton className="h-64 w-full rounded-2xl" />}>
        <MoodCard />
      </React.Suspense>
    </div>
  );
}
