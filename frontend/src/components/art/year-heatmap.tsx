import * as React from 'react';
import { cn } from '@/lib/utils';
import type { YearDay } from '@/lib/types';

const WEEKDAYS = ['Mon', '', 'Wed', '', 'Fri', '', 'Sun'];

/** Local YYYY-MM-DD. `toISOString` would shift the date either side of UTC. */
function iso(d: Date) {
  return d.toLocaleDateString('en-CA');
}

/**
 * How a square is filled.
 *
 * Same rule as the month dots, so the two views cannot disagree: one place is
 * a wash of its colour, several is a hard-edged split. Busier days are opaquer
 * rather than a different hue — the colours already mean "which place", and
 * making them mean intensity too would collide.
 */
function fill(accents: string[], visits: number): string {
  const strength = Math.min(1, 0.55 + visits * 0.22);
  const colours = (accents.length ? accents : ['peach'])
    .slice(0, 3)
    .map((a) => `color-mix(in oklab, var(--${a}) ${Math.round(strength * 100)}%, transparent)`);

  if (colours.length === 1) return colours[0];
  const step = 100 / colours.length;
  return `linear-gradient(135deg, ${colours.map((c, i) => `${c} ${i * step}% ${(i + 1) * step}%`).join(', ')})`;
}

type Cell = { date: Date; inYear: boolean };
type Month = { month: number; label: string; weeks: Cell[][] };

/**
 * A year as a wall of squares, Monday at the top, one column per week.
 *
 * The grid is built from the calendar rather than from the data: every day of
 * the year gets a square whether or not anything happened, because the empty
 * ones are half the picture. Days after today are drawn fainter — an unlived
 * Thursday is not a missed one.
 *
 * Weeks are gathered into months so each name is written once, over the block
 * it names, with a gap between blocks. A week that straddles a boundary belongs
 * to the month it starts in — splitting it would break the seven-day columns,
 * and the gap lands close enough to read as the turn of the month.
 *
 * Scrolls horizontally on its own rather than squeezing: 53 columns at a
 * readable size does not fit a phone, and a year crushed to 4px a week tells
 * you nothing.
 */
export function YearHeatmap({
  year, days, className,
}: { year: number; days: YearDay[]; className?: string }) {
  const marked = React.useMemo(
    () => new Map(days.map((d) => [d.attendance_date, d])),
    [days],
  );

  const months = React.useMemo<Month[]>(() => {
    const first = new Date(year, 0, 1);
    const start = new Date(first);
    start.setDate(start.getDate() - ((first.getDay() + 6) % 7));   // back to Monday

    const last = new Date(year, 11, 31);
    const out: Month[] = [];
    const cursor = new Date(start);

    while (cursor <= last) {
      const week: Cell[] = [];
      for (let i = 0; i < 7; i++) {
        week.push({ date: new Date(cursor), inYear: cursor.getFullYear() === year });
        cursor.setDate(cursor.getDate() + 1);
      }

      // The week's own month: the first day of it that falls inside the year,
      // so the leading week of January is not filed under December.
      const owner = week.find((c) => c.inYear)!.date;
      const month = owner.getMonth();

      if (out.at(-1)?.month === month) out.at(-1)!.weeks.push(week);
      else out.push({
        month,
        label: owner.toLocaleDateString(undefined, { month: 'short' }),
        weeks: [week],
      });
    }
    return out;
  }, [year]);

  const todayIso = iso(new Date());

  return (
    <div className={cn('w-full', className)}>
      <div className="overflow-x-auto pb-1">
        <div className="flex w-max items-start gap-3">
          {/* The weekday rail. Alternate labels only; seven would be a wall. */}
          <div className="flex shrink-0 flex-col gap-[3px] pt-[15px]">
            {WEEKDAYS.map((d, i) => (
              <span
                key={i}
                className="h-3 text-[9px] leading-3 font-bold text-muted-foreground/70"
              >
                {d}
              </span>
            ))}
          </div>

          {months.map((m) => (
            <div key={m.month} className="flex flex-col">
              <span className="h-[12px] text-[9px] leading-3 font-bold whitespace-nowrap text-muted-foreground/70">
                {m.label}
              </span>

              <div className="flex gap-[3px]">
                {m.weeks.map((week, wi) => (
                  <div key={wi} className="flex flex-col gap-[3px]">
                    {week.map(({ date, inYear }) => {
                      const key = iso(date);
                      const hit = inYear ? marked.get(key) : undefined;
                      const future = key > todayIso;

                      if (!inYear) return <span key={key} className="size-3" />;

                      return (
                        <div
                          key={key}
                          title={hit
                            ? `${key} — ${hit.place_names.join(' · ')}`
                            : `${key} — nothing`}
                          className={cn(
                            'size-3 rounded-[3px] transition-colors',
                            !hit && (future
                              ? 'bg-foreground/[0.04]'
                              : 'bg-foreground/[0.09]'),
                            key === todayIso && 'ring-2 ring-primary/70',
                          )}
                          style={hit ? { background: fill(hit.accents, hit.visit_count) } : undefined}
                        />
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="mt-2 flex items-center justify-end gap-1.5 text-[10px] font-bold text-muted-foreground/70">
        <span>nothing</span>
        <span className="size-3 rounded-[3px] bg-foreground/[0.09]" />
        {[1, 2, 3].map((n) => (
          <span key={n} className="size-3 rounded-[3px]" style={{ background: fill(['peach'], n) }} />
        ))}
        <span>busier</span>
      </div>
    </div>
  );
}
