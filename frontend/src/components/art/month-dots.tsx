import * as React from 'react';
import { cn } from '@/lib/utils';

type Day = { attendance_date: string; gym_name: string; accent: string };

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

/**
 * A month as a grid of soft dots. Days you showed up bloom in their gym's colour;
 * the rest stay as quiet outlines. No judgement, just a picture.
 */
export function MonthDots({
  year, month, days, className,
}: { year: number; month: number; days: Day[]; className?: string }) {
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

          return (
            <div
              key={iso}
              title={hit ? `${iso} — ${hit.gym_name}` : iso}
              className={cn(
                'grid aspect-square place-items-center rounded-full text-[11px] font-bold transition-all duration-300',
                hit
                  ? 'text-foreground shadow-sm'
                  : 'border border-dashed border-border/70 text-muted-foreground/50',
                isToday && 'ring-2 ring-primary/60 ring-offset-2 ring-offset-transparent',
              )}
              style={hit ? { background: `color-mix(in oklab, var(--${hit.accent}) 70%, transparent)` } : undefined}
            >
              {day}
            </div>
          );
        })}
      </div>
    </div>
  );
}
