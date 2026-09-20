import * as React from 'react';
import { Bar, BarChart, XAxis } from 'recharts';
import { toast } from 'sonner';
import {
  ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig,
} from '@/components/ui/chart';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, ApiError } from '@/lib/api';
import type { Mood, MoodSlice, MoodStats } from '@/lib/types';

/**
 * The four buckets, bottom of the stack first.
 *
 * Colours come from the shared accent set rather than a red-to-green ramp:
 * "tired" is not a failure state, it is what a hard session feels like, and
 * painting it red would turn an honest log into a scoreboard.
 */
const MOODS: { key: Mood; label: string }[] = [
  { key: 'great', label: 'Great 🤩' },
  { key: 'good', label: 'Good 🙂' },
  { key: 'okay', label: 'Okay 😌' },
  { key: 'tired', label: 'Tired 🥱' },
];

const ACCENT: Record<Mood, string> = {
  great: 'sage', good: 'sky', okay: 'butter', tired: 'lavender',
};

const CONFIG = Object.fromEntries(
  MOODS.map(({ key, label }) => [key, { label, color: `var(--${ACCENT[key]})` }]),
) satisfies ChartConfig;

/**
 * Below this many recorded moods the app says nothing rather than something
 * shaped like a finding. Same threshold and same reasoning as the rhythm
 * sentence: a personality drawn from four data points is the app inventing one.
 */
const ENOUGH = 8;
/** ...and a single slice needs its own floor before it can be ranked at all. */
const ENOUGH_PER_SLICE = 3;

type Row = MoodSlice & { key: string; label: string };

/** Share of a slice's recorded moods that were `great` or `good`. */
function upbeat(s: MoodSlice) {
  return s.recorded === 0 ? 0 : (s.by_mood.great + s.by_mood.good) / s.recorded;
}

/**
 * The sentence the chart is there to support -- or nothing at all.
 *
 * Only rows with enough of their own moods can be ranked, and the comparison is
 * only drawn when the two ends are actually far apart. "Mornings feel 2% better
 * than evenings" is noise wearing a conclusion's clothes.
 */
function line(rows: Row[], recorded: number, noun: string): string | null {
  if (recorded < ENOUGH) return null;

  const ranked = rows
    .filter((r) => r.recorded >= ENOUGH_PER_SLICE)
    .sort((a, b) => upbeat(b) - upbeat(a));
  if (ranked.length < 2) return null;

  const best = ranked[0];
  const worst = ranked[ranked.length - 1];
  const pct = (r: Row) => Math.round(upbeat(r) * 100);
  if (pct(best) - pct(worst) < 15) return `No ${noun} feels much better than another - ${pct(best)}% great or good across the board.`;

  // Not lowercased: half of these labels are place names, and "against 33% for
  // pool" reads as a typo rather than a sentence.
  return `${best.label} feels best: ${pct(best)}% great or good, against ${pct(worst)}% for ${worst.label}.`;
}

/**
 * How it felt, cut two ways.
 *
 * `mood` has been collected on every visit since the journal shipped and was
 * write-only -- the export dumped it and nothing ever read it back. Both cuts
 * are all-time, because mood is optional and a single year rarely carries
 * enough of it to say anything.
 */
export function MoodCard() {
  const [mood, setMood] = React.useState<MoodStats | null>(null);
  const [tab, setTab] = React.useState('band');

  React.useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const { mood: m } = await api.attendance.mood();
        if (live) setMood(m);
      } catch (err) {
        toast.error(err instanceof ApiError ? err.message : 'Could not read your moods.');
      }
    })();
    return () => { live = false; };
  }, []);

  const bands = React.useMemo<Row[]>(
    () => mood?.by_band.map((b) => ({ ...b, key: b.band })) ?? [],
    [mood],
  );

  // Places are capped at five: the chart is a shape, not a directory, and every
  // axis label has to survive a 375px phone without colliding with its
  // neighbour. The full name is still in the tooltip.
  const places = React.useMemo<Row[]>(
    () => mood?.by_place.slice(0, 5).map((p) => ({ ...p, key: p.gym_id, label: p.name })) ?? [],
    [mood],
  );

  const rows = tab === 'band' ? bands : places;
  const sentence = mood ? line(rows, mood.recorded, tab === 'band' ? 'time of day' : 'place') : null;

  return (
    <Card className="animate-rise" style={{ animationDelay: '0.15s' }}>
      <CardHeader>
        <CardTitle className="font-display">How it felt</CardTitle>
        <CardDescription className="text-pretty">
          {mood === null
            ? 'Reading back what you logged…'
            : mood.recorded === 0
              ? 'Nothing logged yet - add a mood to a visit in your journal and it will start showing up here.'
              : sentence ?? `${mood.recorded} of ${mood.visits} visits carry a mood. A few more and this will have something to say.`}
        </CardDescription>
      </CardHeader>

      {mood === null ? (
        <Skeleton className="h-44 w-full rounded-xl" />
      ) : mood.recorded === 0 ? null : (
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="mb-2">
            <TabsTrigger value="band">Time of day</TabsTrigger>
            <TabsTrigger value="place" disabled={places.length < 2}>Place</TabsTrigger>
          </TabsList>

          <TabsContent value="band"><Stacks rows={bands} /><Legend /></TabsContent>
          <TabsContent value="place"><Stacks rows={places} /><Legend /></TabsContent>
        </Tabs>
      )}
    </Card>
  );
}

/** The stack itself. Counts, never percentages -- 100% of two visits is two. */
function Stacks({ rows }: { rows: Row[] }) {
  const data = React.useMemo(
    () => rows.map((r) => ({
      label: r.label.length > 10 ? `${r.label.slice(0, 9)}…` : r.label,
      full: r.label,
      ...r.by_mood,
    })),
    [rows],
  );

  return (
    <ChartContainer config={CONFIG} className="aspect-auto h-44 w-full">
      <BarChart accessibilityLayer data={data} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
        <XAxis
          dataKey="label"
          tickLine={false}
          axisLine={false}
          tickMargin={6}
          interval={0}
          tick={{ fontSize: 10, fontWeight: 700 }}
        />

        <ChartTooltip
          cursor={{ radius: 3 }}
          isAnimationActive={false}
          content={
            <ChartTooltipContent
              className="animate-in fade-in-0 zoom-in-95 duration-150 ease-out"
              indicator="dot"
              labelFormatter={(_, payload) => payload?.[0]?.payload?.full ?? ''}
            />
          }
        />

        {MOODS.map(({ key }, i) => (
          <Bar
            key={key}
            dataKey={key}
            stackId="mood"
            fill={`var(--color-${key})`}
            // Only the top of the stack is rounded, so the segments read as one
            // bar rather than four stacked pills.
            radius={i === MOODS.length - 1 ? [3, 3, 0, 0] : 0}
            isAnimationActive={false}
          />
        ))}

      </BarChart>
    </ChartContainer>
  );
}

/*
 * Hand-rolled, like the heatmap's. Recharts hands its own legend the series in
 * alphabetical order, which puts Good before Great and leaves the key
 * disagreeing with the stack it is describing.
 */
function Legend() {
  return (
    <div className="text-muted-foreground/80 mt-1 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[10px] font-bold">
      {MOODS.map(({ key, label }) => (
        <span key={key} className="flex items-center gap-1.5">
          <span
            className="size-2 shrink-0 rounded-[2px]"
            style={{ background: `var(--${ACCENT[key]})` }}
          />
          {label}
        </span>
      ))}
    </div>
  );
}
