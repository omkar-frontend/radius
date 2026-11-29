import { Loader2, MapPinOff, Navigation, Sparkles } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatDistance } from '@/hooks/use-geolocation';

export type OrbState = 'locating' | 'blocked' | 'lost' | 'confirming' | 'no-gyms' | 'far' | 'ready' | 'done' | 'busy';

type Props = {
  state: OrbState;
  distance?: number | null;
  radius?: number | null;
  /** How sure the phone is of that distance, in metres. */
  accuracy?: number | null;
  gymName?: string | null;
  /**
   * Pinned places still unmarked today.
   *
   * A day can hold one mark per place, so "done" is not the end of the day
   * unless this is 0 - with badminton still open the orb says so rather than
   * waving you off until tomorrow.
   */
  pending?: number;
  onCheckIn: () => void;
};

const SIZE = 300;
const R = 128;
const CIRC = 2 * Math.PI * R;

/**
 * How "warm" the orb glows, 0 → 1.
 * Logarithmic: touching the fence is 1, a hundred fence-widths away is 0.
 * Linear would spend its whole range on the last few metres.
 */
function warmth(distance?: number | null, radius?: number | null) {
  if (distance == null || !radius) return 0;
  if (distance <= radius) return 1;
  const decades = Math.log10(distance / radius) / 2;
  return Math.max(0, 1 - decades);
}

export function CheckInOrb({
  state, distance, radius, accuracy, gymName, pending = 0, onCheckIn,
}: Props) {
  const heat = warmth(distance, radius);
  const inRange = state === 'ready' || state === 'done';
  const clickable = state === 'ready';

  const copy: Record<OrbState, { title: string; sub: string }> = {
    locating: { title: 'Finding you…', sub: 'Hold still for a moment' },
    blocked: { title: 'Location is off', sub: 'Turn it on to check in' },
    lost: { title: 'Can’t find you', sub: 'Try your location again' },
    'no-gyms': { title: 'No places yet', sub: 'Pin your gym first' },
    far: {
      title: distance != null ? formatDistance(distance) : 'Somewhere out there',
      // The ± is not decoration: at a 20 m fence a ±15 m reading is the
      // difference between "go closer" and "your phone cannot tell yet".
      sub: [
        gymName ? `from ${gymName}` : 'from your nearest place',
        accuracy != null ? `± ${formatDistance(accuracy)}` : null,
      ].filter(Boolean).join(' · '),
    },
    ready: {
      title: "You're here!",
      sub: gymName ? `Tap to mark ${gymName}` : 'Tap to mark today',
    },
    confirming: { title: 'One second…', sub: 'Checking where you are' },
    busy: { title: 'One second…', sub: 'Marking you present' },
    done: {
      title: 'Marked!',
      // Being done here is not being done for the day.
      sub: pending > 0
        ? `${gymName ? `${gymName} done · ` : ''}${pending} more place${pending > 1 ? 's' : ''} open today`
        : gymName ? `at ${gymName}` : 'See you tomorrow',
    },
  };

  return (
    <div className="relative grid place-items-center">
      {/* halo */}
      <div
        className={cn(
          'absolute rounded-full blur-3xl transition-all duration-700',
          inRange ? 'bg-sage/50 dark:bg-sage/30' : 'bg-peach/35 dark:bg-peach/20',
        )}
        style={{ width: SIZE * 0.9, height: SIZE * 0.9, opacity: 0.35 + heat * 0.55 }}
      />

      <button
        type="button"
        onClick={onCheckIn}
        disabled={!clickable}
        aria-label={clickable ? 'Mark attendance for today' : copy[state].title}
        className={cn(
          'group relative grid place-items-center rounded-full outline-none transition-transform duration-300',
          'focus-visible:ring-8 focus-visible:ring-ring/30',
          clickable ? 'animate-breathe cursor-pointer hover:scale-[1.03] active:scale-[0.97]' : 'cursor-default',
        )}
        style={{ width: SIZE, height: SIZE }}
      >
        <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} className="absolute inset-0 -rotate-90">
          <defs>
            <linearGradient id="orb-arc" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor={inRange ? 'var(--sage)' : 'var(--peach)'} />
              <stop offset="100%" stopColor={inRange ? 'var(--butter)' : 'var(--blush)'} />
            </linearGradient>
          </defs>

          {/* the geofence itself, drawn as a dashed ring that turns slowly */}
          <circle
            cx={SIZE / 2} cy={SIZE / 2} r={R + 14}
            fill="none" stroke="currentColor" strokeWidth={1.5}
            strokeDasharray="2 10" strokeLinecap="round"
            className="text-muted-foreground/45 origin-center [animation:spin_60s_linear_infinite]"
          />

          <circle cx={SIZE / 2} cy={SIZE / 2} r={R} fill="none" strokeWidth={12}
            className="stroke-muted/80" strokeLinecap="round" />

          <circle
            cx={SIZE / 2} cy={SIZE / 2} r={R}
            fill="none" stroke="url(#orb-arc)" strokeWidth={12} strokeLinecap="round"
            strokeDasharray={CIRC}
            strokeDashoffset={CIRC * (1 - heat)}
            className="transition-[stroke-dashoffset] duration-700 ease-out"
          />
        </svg>

        {/* the soft body of the orb */}
        <div
          className={cn(
            'grid size-[210px] place-items-center rounded-full text-center transition-colors duration-500',
            'bg-gradient-to-br shadow-inner',
            inRange
              ? 'from-sage/45 via-butter/35 to-peach/35'
              : 'from-card/85 via-card/70 to-muted/70',
          )}
        >
          <div className="flex flex-col items-center gap-1.5 px-6">
            <Glyph state={state} />
            <p className="font-display text-2xl leading-tight font-semibold text-balance">
              {copy[state].title}
            </p>
            <p className="text-xs font-semibold text-muted-foreground text-balance">
              {copy[state].sub}
            </p>
            {state === 'far' && radius != null && (
              <p className="mt-1 text-[11px] font-bold text-muted-foreground/80">
                get within {formatDistance(radius)}
              </p>
            )}
          </div>
        </div>
      </button>
    </div>
  );
}

function Glyph({ state }: { state: OrbState }) {
  const cls = 'size-7 mb-0.5';
  switch (state) {
    case 'locating':
    case 'confirming':
    case 'busy':
      return <Loader2 className={cn(cls, 'animate-spin text-muted-foreground')} />;
    case 'blocked':
    case 'lost':
    case 'no-gyms':
      return <MapPinOff className={cn(cls, 'text-muted-foreground')} />;
    case 'far':
      return <Navigation className={cn(cls, 'text-primary')} />;
    case 'ready':
      return <Sparkles className={cn(cls, 'animate-pulse text-primary')} />;
    case 'done':
      return <span className="animate-pop text-4xl leading-none">🌻</span>;
  }
}
