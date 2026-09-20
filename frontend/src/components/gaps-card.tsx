import * as React from 'react';
import { CalendarOff, Repeat, Sprout } from 'lucide-react';
import { toast } from 'sonner';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { api, ApiError } from '@/lib/api';
import type { Gaps, Span } from '@/lib/types';

/** "4 Mar", in whatever the reader's locale calls that. Noon dodges the UTC shift. */
function pretty(iso: string) {
  return new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, {
    day: 'numeric', month: 'short',
  });
}

/** A span reads as one date when it is one day, and a range when it is not. */
function when(span: Span) {
  return span.from === span.to ? pretty(span.from) : `${pretty(span.from)}–${pretty(span.to)}`;
}

const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

/**
 * The sentence under the heading: where you stand right now.
 *
 * Deliberately not a scold. An absence that is still running is reported as a
 * fact and nothing more -- the app's whole premise is that there are no streak
 * police -- and a day already marked gets told so rather than shown a zero.
 */
function standing(g: Gaps): string {
  if (!g.first_visit || g.current_gap == null) return 'Nothing marked yet.';
  if (g.current_gap === 0) return 'Marked today.';
  if (g.current_gap === 1) return 'Last marked yesterday.';
  return `${days(g.current_gap)} since the last mark.`;
}

/**
 * The absences, named.
 *
 * The heatmap above draws every empty day and never says how long the empty
 * runs were, which is the half of the picture you can actually act on. All of
 * it is all-time rather than per-year: a gap that straddles New Year is still
 * one gap, and cutting it at the year boundary would halve it on both screens.
 */
export function GapsCard() {
  const [gaps, setGaps] = React.useState<Gaps | null>(null);

  React.useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const { gaps: g } = await api.attendance.gaps();
        if (live) setGaps(g);
      } catch (err) {
        toast.error(err instanceof ApiError ? err.message : 'Could not measure your gaps.');
      }
    })();
    return () => { live = false; };
  }, []);

  return (
    <Card className="animate-rise" style={{ animationDelay: '0.05s' }}>
      <CardHeader>
        <CardTitle className="font-display">Runs and gaps</CardTitle>
        <CardDescription className="text-pretty">
          {gaps ? standing(gaps) : 'Measuring the quiet stretches…'}
        </CardDescription>
      </CardHeader>

      {gaps === null ? (
        <Skeleton className="h-24 w-full rounded-xl" />
      ) : !gaps.first_visit ? (
        <p className="text-muted-foreground text-sm text-pretty">
          Mark a few days and this will start keeping count of the runs between them.
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Tile
            icon={<Sprout className="size-4" />}
            tone="sage"
            label="Longest run"
            value={gaps.longest_run ? days(gaps.longest_run.days) : '-'}
            detail={gaps.longest_run ? when(gaps.longest_run) : 'nothing yet'}
          />
          <Tile
            icon={<CalendarOff className="size-4" />}
            tone="lavender"
            label="Longest gap"
            value={gaps.longest_gap ? days(gaps.longest_gap.days) : '-'}
            /* Only gaps you came back from are ranked -- see attendance_gaps(). */
            detail={gaps.longest_gap ? when(gaps.longest_gap) : 'never missed a day'}
          />
          <Tile
            icon={<Repeat className="size-4" />}
            tone="peach"
            label="Comebacks"
            value={String(gaps.comebacks)}
            detail={gaps.comebacks === 0
              ? 'no week-long breaks'
              : `after a week or more off`}
          />
        </div>
      )}

      {gaps?.first_visit && gaps.days_marked != null && gaps.days_tracked != null && (
        <p className="text-muted-foreground mt-1 text-xs font-semibold">
          {gaps.days_marked} of {gaps.days_tracked} days marked since {pretty(gaps.first_visit)}.
        </p>
      )}
    </Card>
  );
}

function Tile({
  icon, label, value, detail, tone,
}: {
  icon: React.ReactNode; label: string; value: string; detail: string; tone: string;
}) {
  return (
    <div
      className="card-soft rounded-lg p-4"
      style={{ background: `color-mix(in oklab, var(--${tone}) 16%, var(--card))` }}
    >
      <p className="text-muted-foreground flex items-center gap-1.5 text-xs font-bold tracking-wide uppercase">
        {icon}{label}
      </p>
      <p className="font-display mt-1.5 text-2xl leading-none font-bold">{value}</p>
      <p className="text-muted-foreground mt-1 text-xs font-semibold">{detail}</p>
    </div>
  );
}
