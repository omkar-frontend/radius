import * as React from 'react';
import { cn } from '@/lib/utils';
import type { CalendarDay } from '@/lib/types';

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

/**
 * How a day's dot is filled.
 *
 * One place is a flat wash of its colour. Two or more places is a hard-edged
 * split between them - a day that held the gym and badminton should look
 * different from a day that held one of them, without needing a legend.
 */
function fill(accents: string[]): string {
  const colours = (accents.length ? accents : ['peach'])
    .slice(0, 3)
    .map((a) => `color-mix(in oklab, var(--${a}) 70%, transparent)`);

  if (colours.length === 1) return colours[0];

  const step = 100 / colours.length;
  const stops = colours
    .map((c, i) => `${c} ${i * step}% ${(i + 1) * step}%`)
    .join(', ');
  return `linear-gradient(135deg, ${stops})`;
}

/**
 * A month as a grid of soft dots. Days you showed up bloom in their place's
 * colour; the rest stay as quiet outlines. No judgement, just a picture.
 *
 * One dot per DAY, not per visit - a day with two places is still one dot, but
 * a busier-looking one.
 */
export function MonthDots({
  year, month, days, className,
}: { year: number; month: number; days: CalendarDay[]; className?: string }) {
  const marked = React.useMemo(
    () => new Map(days.map((d) => [d.attendance_date, d])),
    [days],
  );

  const first = new Date(Date.UTC(year, month - 1, 1));
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  // Monday-first offset
  const lead = (first.getUTCDay() + 6) % 7;

  const todayIso = new Date().toLocaleDateString('en-CA');

  return (
    <div className={cn('mx-auto w-full max-w-[20rem]', className)}>
      <div className="mb-2 grid grid-cols-7 gap-1.5 text-center text-[10px] font-bold text-muted-foreground/70">
        {WEEKDAYS.map((d, i) => <span key={i}>{d}</span>)}
      </div>

      <div className="grid grid-cols-7 gap-1.5">
        {Array.from({ length: lead }, (_, i) => <span key={`pad-${i}`} />)}

        {Array.from({ length: daysInMonth }, (_, i) => {
          const day = i + 1;
          const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
          const hit = marked.get(iso);
          const isToday = iso === todayIso;
          const multi = (hit?.visit_count ?? 0) > 1;

          return (
            <div
              key={iso}
              title={hit
                ? `${iso} - ${hit.places.map((p) => p.gym_name).join(' · ')}`
                : iso}
              className={cn(
                'grid aspect-square place-items-center rounded-full text-[11px] font-bold transition-all duration-300',
                hit
                  ? 'text-foreground shadow-sm'
                  : 'border border-dashed border-border/70 text-muted-foreground/50',
                // A second ring for a multi-place day, so it reads as "more"
                // even at a glance and even for colour-blind eyes.
                multi && 'ring-2 ring-foreground/25',
                isToday && 'ring-2 ring-primary/60 ring-offset-2 ring-offset-transparent',
              )}
              style={hit ? { background: fill(hit.accents) } : undefined}
            >
              {day}
            </div>
          );
        })}
      </div>
    </div>
  );
}
