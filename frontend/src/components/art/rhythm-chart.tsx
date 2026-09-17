import * as React from 'react';
import { Bar, BarChart, Cell, XAxis } from 'recharts';
import { ChartContainer, ChartTooltip, type ChartConfig } from '@/components/ui/chart';
import { cn } from '@/lib/utils';

export type RhythmDatum = {
  /** The axis tick. Empty draws nothing — 24 hours labelled is a smear. */
  tick: string;
  /** Written out in full for the tooltip, where "9 AM" has room to breathe. */
  label: string;
  value: number;
  /** The typical hour or day, drawn at full strength. */
  emphasis?: boolean;
};

type Row = RhythmDatum & { index: number };

/**
 * The tooltip is the reason these are charts and not pictures.
 *
 * Hovering one bar answers a question about its neighbours too: 9am on its own
 * is a number, but 9am between a dead 8am and a busy 10am is a habit drifting
 * later. So the hovered bucket is shown inside its window rather than alone,
 * with the band's share of the year underneath.
 *
 * Both histograms are cyclical — midnight follows 11pm, Monday follows Sunday —
 * so the window wraps rather than truncating at the ends.
 */
function RhythmTooltip({
  active, payload, rows, total, span,
}: {
  active?: boolean;
  payload?: { payload: Row }[];
  rows: Row[];
  total: number;
  span: number;
}) {
  if (!active || !payload?.length) return null;

  const centre = payload[0].payload;
  const window = Array.from({ length: span * 2 + 1 }, (_, i) =>
    rows[(centre.index - span + i + rows.length) % rows.length]);
  const band = window.reduce((n, r) => n + r.value, 0);
  const share = total > 0 ? Math.round((band / total) * 100) : 0;

  return (
    <div className="animate-in fade-in-0 zoom-in-95 grid min-w-[9.5rem] gap-1.5 rounded-lg border border-border/50 bg-background px-2.5 py-1.5 text-xs shadow-xl duration-150 ease-out">
      <div className="grid gap-1">
        {window.map((r) => {
          const here = r.index === centre.index;
          return (
            <div
              key={r.index}
              className={cn(
                'flex items-center gap-2',
                !here && 'text-muted-foreground',
              )}
            >
              <span
                className="size-2.5 shrink-0 rounded-[2px]"
                style={{
                  background: 'var(--color-value)',
                  opacity: r.value === 0 ? 0.15 : here ? 1 : 0.4,
                }}
              />
              <span className={cn('flex-1', here && 'font-medium')}>{r.label}</span>
              <span className={cn('font-mono tabular-nums', here && 'font-medium text-foreground')}>
                {r.value}
              </span>
            </div>
          );
        })}
      </div>

      <div className="border-t border-border/50 pt-1.5 text-[10px] text-muted-foreground">
        {window[0].label}–{window[window.length - 1].label} ·{' '}
        <span className="font-mono tabular-nums">{band}</span>{' '}
        visit{band === 1 ? '' : 's'}
        {total > 0 && ` · ${share}% of all`}
      </div>
    </div>
  );
}

/** Ticks are drawn by hand so the typical bucket can be picked out in bold. */
function Tick({ x, y, payload, rows }: {
  x?: number; y?: number; payload?: { index: number }; rows: Row[];
}) {
  const row = payload ? rows[payload.index] : undefined;
  if (!row?.tick) return null;

  return (
    <text
      x={x} y={y} dy={10} textAnchor="middle"
      className={cn(
        'text-[9px] font-bold',
        row.emphasis ? 'fill-foreground' : 'fill-muted-foreground/70',
      )}
    >
      {row.tick}
    </text>
  );
}

/**
 * One histogram — hours of the day, or days of the week.
 *
 * Scaled to the tallest bar rather than to the total, so the shape of the habit
 * is what shows. Empty buckets keep their slot and draw a hairline: a Wednesday
 * you never go is part of the pattern, and dropping it would quietly redraw the
 * week as six days long.
 */
export function RhythmChart({
  data, accent = 'peach', span = 1, className,
}: {
  data: RhythmDatum[];
  accent?: string;
  /** How many buckets either side the tooltip reads out. */
  span?: number;
  className?: string;
}) {
  const rows = React.useMemo<Row[]>(
    () => data.map((d, index) => ({ ...d, index })),
    [data],
  );
  const total = React.useMemo(() => rows.reduce((n, r) => n + r.value, 0), [rows]);

  const config = React.useMemo<ChartConfig>(
    () => ({ value: { label: 'Visits', color: `var(--${accent})` } }),
    [accent],
  );

  return (
    <ChartContainer config={config} className={cn('aspect-auto h-28 w-full', className)}>
      <BarChart accessibilityLayer data={rows} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
        <XAxis
          dataKey="tick"
          tickLine={false}
          axisLine={false}
          interval={0}
          tickMargin={0}
          height={16}
          tick={<Tick rows={rows} />}
        />

        <ChartTooltip
          cursor={{ radius: 3 }}
          /*
           * Recharts animates the wrapper's transform, so a tooltip opening
           * for the first time slides in from the chart's top-left corner —
           * a shape crossing the card at speed for no reason. Off, it simply
           * appears where it belongs and fades up, and afterwards it tracks
           * the pointer exactly rather than trailing it.
           */
          isAnimationActive={false}
          content={<RhythmTooltip rows={rows} total={total} span={span} />}
        />

        <Bar
          dataKey="value"
          radius={[3, 3, 0, 0]}
          // A floor of 2px so an empty bucket is still a visible tick rather
          // than a gap the eye reads as missing data.
          minPointSize={2}
          activeBar={{ fillOpacity: 1 }}
          isAnimationActive={false}
        >
          {rows.map((r) => (
            <Cell
              key={r.index}
              fill={r.value === 0 ? 'var(--foreground)' : 'var(--color-value)'}
              fillOpacity={r.value === 0 ? 0.1 : r.emphasis ? 1 : 0.65}
            />
          ))}
        </Bar>
      </BarChart>
    </ChartContainer>
  );
}
