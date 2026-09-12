import { cn } from '@/lib/utils';

/**
 * A row of bars for one histogram — hours of the day, or days of the week.
 *
 * Scaled to the tallest bar rather than to the total, so the shape of the habit
 * is what shows. Empty buckets keep their slot and draw a hairline: a Wednesday
 * you never go is part of the pattern, and dropping it would quietly redraw the
 * week as six days long.
 */
export function RhythmBars({
  data, accent = 'peach', className,
}: {
  data: { label: string; value: number; emphasis?: boolean; title?: string }[];
  accent?: string;
  className?: string;
}) {
  const peak = Math.max(1, ...data.map((d) => d.value));

  return (
    <div className={cn('flex items-end gap-[3px]', className)}>
      {data.map((d, i) => (
        <div key={i} className="flex min-w-0 flex-1 flex-col items-center gap-1">
          <div className="flex h-20 w-full items-end justify-center" title={d.title ?? `${d.label}: ${d.value}`}>
            <div
              className={cn(
                'w-full rounded-t-[3px] transition-[height] duration-700 ease-out',
                d.value === 0 && 'bg-foreground/10',
              )}
              style={{
                // A floor of 2px so an empty bucket is still a visible tick
                // rather than a gap the eye reads as missing data.
                height: `${Math.max(2, (d.value / peak) * 80)}px`,
                ...(d.value > 0
                  ? { background: `color-mix(in oklab, var(--${accent}) ${d.emphasis ? 100 : 65}%, transparent)` }
                  : {}),
              }}
            />
          </div>
          <span
            className={cn(
              'truncate text-[9px] leading-none font-bold',
              d.emphasis ? 'text-foreground' : 'text-muted-foreground/70',
            )}
          >
            {d.label}
          </span>
        </div>
      ))}
    </div>
  );
}
