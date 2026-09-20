import * as React from 'react';
import { Crosshair, Loader2, MapPin, Minus, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Saving } from '@/components/saving';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter,
  DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { formatDistance, haversineMeters, useGeolocation } from '@/hooks/use-geolocation';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';
import type { Accent, Gym, PlaceStats } from '@/lib/types';

const ACCENTS: Accent[] = ['peach', 'sage', 'lavender', 'sky', 'butter', 'blush'];

const RADIUS_MIN = 1;
const RADIUS_MAX = 200;
const clampRadius = (v: number) => Math.min(RADIUS_MAX, Math.max(RADIUS_MIN, Math.round(v)));

/**
 * Leaflet is ~150 kB and only ever appears inside this dialog, so it is fetched
 * the first time someone opens the form rather than on first paint.
 */
const MapPicker = React.lazy(() =>
  import('@/components/map-picker').then((m) => ({ default: m.MapPicker })),
);

export function PlacesPage() {
  const { fix, loading: geoLoading, error: geoError } = useGeolocation(true);
  const [gyms, setGyms] = React.useState<Gym[] | null>(null);
  const [editing, setEditing] = React.useState<Gym | null>(null);
  const [open, setOpen] = React.useState(false);
  /** Visit counts per place. Null until the first load answers. */
  const [usage, setUsage] = React.useState<PlaceStats[] | null>(null);
  /** Which cards have something in flight, so each one can say so itself. */
  const [pending, setPending] = React.useState<Record<string, 'saving' | 'removing'>>({});

  const mark = (id: string, state: 'saving' | 'removing' | null) =>
    setPending((prev) => {
      const next = { ...prev };
      if (state) next[id] = state;
      else delete next[id];
      return next;
    });

  const usageByGym = React.useMemo(
    () => new Map((usage ?? []).map((u) => [u.gym_id, u])),
    [usage],
  );
  /*
   * Bars are drawn against the busiest place rather than against the total, so
   * the most-used place always fills its bar and the rest read as fractions of
   * it. Against the total, a tidy three-place split would leave every bar a
   * third full and the comparison would be harder to see, not easier.
   */
  const busiest = React.useMemo(
    () => Math.max(1, ...(usage ?? []).map((u) => u.visits)),
    [usage],
  );
  const totalVisits = React.useMemo(
    () => (usage ?? []).reduce((sum, u) => sum + u.visits, 0),
    [usage],
  );
  /* Places that have actually been used -- pinning a fourth does not make the
     habit span four. */
  const placesUsed = React.useMemo(
    () => (usage ?? []).filter((u) => u.visits > 0).length,
    [usage],
  );

  const load = React.useCallback(async () => {
    try {
      const [list, stats] = await Promise.all([api.gyms.list(), api.gyms.stats()]);
      setGyms(list.gyms);
      setUsage(stats.places);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not load your places.');
      setGyms([]);
      setUsage([]);
    }
  }, []);

  React.useEffect(() => { void load(); }, [load]);

  /*
   * GymDialog is not unmounted when the dialog closes -- Radix only removes its
   * content -- so its field state outlives a visit and "New place" would open
   * holding whatever was typed last time. Bumping this remounts it, and doing
   * so at open time rather than close time leaves the exit animation alone.
   */
  const [formKey, setFormKey] = React.useState(0);
  const openNew = () => { setEditing(null); setFormKey((k) => k + 1); setOpen(true); };
  const openEdit = (gym: Gym) => { setEditing(gym); setFormKey((k) => k + 1); setOpen(true); };

  /*
   * Every mutation used to be followed by a full re-list, so a tap cost two
   * round trips before anything on screen moved. All three endpoints hand back
   * the row they just wrote, so the list is patched from that instead -- one
   * trip, and the card is right the moment it lands.
   */
  const upsert = (saved: Gym) => {
    setGyms((prev) => {
      const list = prev ?? [];
      return list.some((g) => g.id === saved.id)
        ? list.map((g) => (g.id === saved.id ? saved : g))
        : [...list, saved];   // the API orders by created_at, so a new pin is last
    });
  };

  const remove = async (gym: Gym) => {
    mark(gym.id, 'removing');
    try {
      await api.gyms.remove(gym.id);
      setGyms((prev) => prev?.filter((g) => g.id !== gym.id) ?? prev);
      toast(`${gym.name} unpinned.`);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not remove it.');
    } finally {
      mark(gym.id, null);
    }
  };

  const toggleActive = async (gym: Gym) => {
    const wanted = !gym.is_active;
    // Move the switch now. A switch that waits on the network before it slides
    // reads as a switch that does not work, and gets tapped again.
    setGyms((prev) => prev?.map((g) => (g.id === gym.id ? { ...g, is_active: wanted } : g)) ?? prev);
    mark(gym.id, 'saving');
    try {
      const { gym: saved } = await api.gyms.update(gym.id, { isActive: wanted });
      upsert(saved);
    } catch (err) {
      setGyms((prev) => prev?.map((g) => (g.id === gym.id ? gym : g)) ?? prev);
      toast.error(err instanceof ApiError ? err.message : 'Could not update it.');
    } finally {
      mark(gym.id, null);
    }
  };

  return (
    <div className="space-y-7">
      <header className="animate-rise flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl font-bold">Your places</h1>
          <p className="mt-1 text-muted-foreground text-pretty">
            A place is a point on the map plus a fence around it. Walk inside the fence and the day counts.
          </p>
          {/* Only worth saying once there is a split to describe. */}
          {placesUsed > 1 && (
            <p className="mt-1 text-sm font-bold">
              {totalVisits} visits across {placesUsed} places.
            </p>
          )}
        </div>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild>
            <Button size="lg" onClick={openNew}><Plus /> New place</Button>
          </DialogTrigger>
          <GymDialog
            key={formKey}
            gym={editing}
            fix={fix}
            geoLoading={geoLoading}
            // The list is patched before the dialog closes, so the new pin is
            // already there behind it rather than appearing a beat later.
            onSaved={(saved) => { upsert(saved); setOpen(false); }}
          />
        </Dialog>
      </header>

      {geoError && (
        <p className="rounded-2xl bg-butter/25 px-4 py-3 text-sm font-semibold text-pretty">
          🧭 {geoError} You can still type coordinates in by hand.
        </p>
      )}

      {gyms === null ? (
        <div className="grid gap-4 sm:grid-cols-2">
          {Array.from({ length: 2 }, (_, i) => <Skeleton key={i} className="h-44" />)}
        </div>
      ) : gyms.length === 0 ? (
        <Card className="animate-rise items-center py-14 text-center">
          <span className="animate-sway text-5xl leading-none select-none">🗺️</span>
          <CardHeader className="items-center">
            <CardTitle className="font-display text-2xl">Nothing pinned yet</CardTitle>
            <CardDescription className="max-w-sm text-pretty">
              Stand at your gym's front door, then tap below - we'll drop the pin exactly where you are.
            </CardDescription>
          </CardHeader>
          <Button size="lg" onClick={openNew}><Crosshair /> Pin where I am</Button>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {gyms.map((gym, i) => {
            const distance = fix
              ? haversineMeters(fix.latitude, fix.longitude, gym.latitude, gym.longitude)
              : null;
            const inRange = distance != null && distance <= gym.radius_meters;
            const state = pending[gym.id];
            // A place pinned a moment ago has no stats row yet; that is the
            // same story as a place never visited, so it reads as zero rather
            // than as a missing panel.
            const used = usageByGym.get(gym.id) ?? null;

            return (
              <Card
                key={gym.id}
                className={cn(
                  'animate-rise gap-4 transition-opacity',
                  // A card on its way out stops accepting taps, so a second
                  // press cannot land on something that is already gone.
                  state === 'removing' && 'pointer-events-none opacity-50',
                )}
                style={{
                  animationDelay: `${i * 0.05}s`,
                  background: `color-mix(in oklab, var(--${gym.accent}) 14%, var(--card))`,
                }}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <CardTitle className="font-display truncate text-2xl">{gym.name}</CardTitle>
                    <CardDescription className="truncate">
                      {gym.address || `${gym.latitude.toFixed(5)}, ${gym.longitude.toFixed(5)}`}
                    </CardDescription>
                  </div>
                  <span
                    className={cn('mt-1 size-4 shrink-0 rounded-full', !gym.is_active && 'opacity-30')}
                    style={{ background: `var(--${gym.accent})` }}
                  />
                </div>

                <div className="flex flex-wrap gap-2">
                  <Badge variant="outline">fence {formatDistance(gym.radius_meters)}</Badge>
                  {distance != null && (
                    <Badge variant={inRange ? 'success' : 'secondary'}>
                      {inRange ? '✨ you are here' : `${formatDistance(distance)} away`}
                    </Badge>
                  )}
                  {!gym.is_active && <Badge variant="warn">resting</Badge>}
                </div>

                <PlaceUsage loading={usage === null} used={used} accent={gym.accent} busiest={busiest} />

                <div className="mt-auto flex items-center justify-between gap-2 pt-1">
                  <Label className="cursor-pointer gap-2 text-xs">
                    <Switch
                      checked={gym.is_active}
                      disabled={state != null}
                      onCheckedChange={() => void toggleActive(gym)}
                    />
                    {/* The caption doubles as the status line -- there is no
                        room beside it on a phone, and this is the text you are
                        already looking at when you tap the switch. */}
                    {state === 'saving'
                      ? <Saving />
                      : state === 'removing'
                        ? <Saving label="Removing…" />
                        : 'counts for check-ins'}
                  </Label>

                  <div className="flex gap-1">
                    <Button variant="ghost" size="icon-sm" aria-label={`Edit ${gym.name}`} onClick={() => openEdit(gym)}>
                      <Pencil />
                    </Button>
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button variant="ghost" size="icon-sm" aria-label={`Delete ${gym.name}`}>
                          <Trash2 />
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogTitle>Unpin {gym.name}?</AlertDialogTitle>
                        <AlertDialogDescription>
                          {used == null || used.visits === 0
                            ? 'Every day you logged here goes with it. '
                            : used.visits === 1
                              ? 'The one day logged here goes with it. '
                              : `All ${used.visits} days logged here go with it. `}
                          If you just want it to stop counting, flip “counts for check-ins” off
                          instead.
                        </AlertDialogDescription>
                        <AlertDialogFooter>
                          <AlertDialogCancel>Keep it</AlertDialogCancel>
                          <AlertDialogAction onClick={() => void remove(gym)}>Unpin it</AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */

/** "7 AM", in whatever the reader's locale calls that. */
function hourLabel(h: number) {
  return new Date(2000, 0, 1, h).toLocaleTimeString(undefined, { hour: 'numeric' });
}

/**
 * Long enough to mean something. Three weeks survives a holiday and a bad
 * fortnight without accusing anyone of anything.
 */
const QUIET_AFTER_DAYS = 21;

/**
 * Has this place quietly fallen off?
 *
 * A resting place is excluded: that one is deliberate, it already wears a
 * `resting` badge, and telling someone a place they switched off is switched
 * off is the kind of nagging this app exists to avoid.
 */
function drifted(used: PlaceStats): boolean {
  return used.is_active && used.visits > 0 && (used.days_since ?? 0) >= QUIET_AFTER_DAYS;
}

/** Coarse and picturable: "3 weeks", "5 months". Never "134 days". */
function coarse(days: number): string {
  if (days < 60) return `${Math.round(days / 7)} weeks`;
  const months = Math.round(days / 30.44);
  if (months < 24) return `${months} months`;
  const years = Math.round(months / 12);
  return `${years} years`;
}

/**
 * The one-line history of a place: when you were last here, and how often.
 *
 * Recent visits are said in days because that is how you think about them
 * ("two days ago"); anything older becomes a date, because "47 days ago" is a
 * number you have to do arithmetic on to picture.
 */
function lastSeen(used: PlaceStats): string {
  if (used.visits === 0 || used.last_visit == null) return 'Not visited yet';
  const days = used.days_since;
  if (days === 0) return 'Here today';
  if (days === 1) return 'Yesterday';
  if (days != null && days < 7) return `${days} days ago`;

  // A place that has drifted says how LONG rather than when. "Quiet for 5
  // months" is the thing you were going to work out anyway, and by the same
  // logic that turns 47 days into a date, it should not be arithmetic.
  if (drifted(used)) return `Quiet for ${coarse(days!)}`;

  // Noon keeps the date on the right side of midnight in every timezone.
  const when = new Date(`${used.last_visit}T12:00:00`);
  const sameYear = when.getFullYear() === new Date().getFullYear();
  return `Last on ${when.toLocaleDateString(undefined, {
    day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }),
  })}`;
}

/**
 * How much of the habit this place is actually carrying.
 *
 * The bar is the point: with one place it says nothing and with three it shows
 * at a glance which one is real and which one was optimism. It is scaled to
 * the busiest place, so the leader is always full.
 */
function PlaceUsage({
  loading, used, accent, busiest,
}: {
  loading: boolean;
  used: PlaceStats | null;
  accent: Accent;
  busiest: number;
}) {
  if (loading) return <Skeleton className="h-12 w-full rounded-xl" />;

  const visits = used?.visits ?? 0;
  const thisMonth = used?.this_month ?? 0;
  const pct = Math.round((visits / busiest) * 100);

  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <p className="font-display text-2xl leading-none font-bold tabular-nums">
          {visits}
          <span className="ml-1.5 text-sm font-semibold text-muted-foreground">
            {visits === 1 ? 'visit' : 'visits'}
          </span>
        </p>
        {thisMonth > 0 && (
          <p className="text-xs font-bold text-muted-foreground tabular-nums">
            {thisMonth} this month
          </p>
        )}
      </div>

      <div
        className="h-1.5 w-full overflow-hidden rounded-full bg-foreground/8"
        role="img"
        aria-label={`${visits} visits, ${pct}% of your busiest place`}
      >
        <div
          className="h-full rounded-full transition-[width] duration-700 ease-out"
          style={{ width: `${pct}%`, background: `var(--${accent})` }}
        />
      </div>

      <p className={cn(
        'text-xs font-semibold',
        used && drifted(used) ? 'text-foreground/75' : 'text-muted-foreground',
      )}>
        {used ? lastSeen(used) : 'Not visited yet'}
        {/* One or two visits do not establish a habit; saying "usually" off a
            single data point would be the app making something up. */}
        {used != null && used.typical_hour != null && used.visits >= 3 &&
          ` · usually around ${hourLabel(used.typical_hour)}`}
      </p>
    </div>
  );
}

/* -------------------------------------------------------------------------- */

function GymDialog({
  gym, fix, geoLoading, onSaved,
}: {
  gym: Gym | null;
  fix: { latitude: number; longitude: number; accuracy: number } | null;
  geoLoading: boolean;
  onSaved: (gym: Gym) => void;
}) {
  const [name, setName] = React.useState(gym?.name ?? '');
  const [address, setAddress] = React.useState(gym?.address ?? '');
  const [lat, setLat] = React.useState(gym ? String(gym.latitude) : '');
  const [lng, setLng] = React.useState(gym ? String(gym.longitude) : '');
  const [radius, setRadius] = React.useState(gym?.radius_meters ?? 2);
  const [accent, setAccent] = React.useState<Accent>(gym?.accent ?? 'peach');
  const [busy, setBusy] = React.useState(false);

  /**
   * The two text fields stay the single source of truth. The map reads this
   * parsed form and writes back through setPoint, so typing and tapping are
   * the same edit and can never disagree.
   */
  const point = React.useMemo(() => {
    const latitude = Number(lat);
    const longitude = Number(lng);
    if (!lat.trim() || !lng.trim()) return null;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
    if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
    return { latitude, longitude };
  }, [lat, lng]);

  const setPoint = React.useCallback((latitude: number, longitude: number) => {
    setLat(latitude.toFixed(7));
    setLng(longitude.toFixed(7));
  }, []);

  const useMyLocation = () => {
    if (!fix) return;
    setPoint(fix.latitude, fix.longitude);
    toast(`Pinned to where you are (±${formatDistance(fix.accuracy)}).`);
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    // The submit button is disabled while saving, but a disabled button does
    // not stop Enter in a text field from submitting the form again.
    if (busy) return;

    const latitude = Number(lat);
    const longitude = Number(lng);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      toast.error('Those coordinates do not look right.');
      return;
    }

    setBusy(true);
    try {
      const payload = {
        name: name.trim(),
        address: address.trim() || null,
        latitude, longitude,
        radiusMeters: radius,
        accent,
      };
      const { gym: saved } = gym
        ? await api.gyms.update(gym.id, payload)
        : await api.gyms.create(payload);
      toast.success(gym ? 'Updated.' : `${payload.name} is on the map 📍`);
      onSaved(saved);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not save it.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <DialogContent className="max-h-[90dvh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>{gym ? `Edit ${gym.name}` : 'Pin a new place'}</DialogTitle>
        <DialogDescription>
          Stand at the spot you'll walk past every time - the front door usually works best.
        </DialogDescription>
      </DialogHeader>

      <form onSubmit={save} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="gym-name">Name</Label>
          <Input id="gym-name" value={name} onChange={(e) => setName(e.target.value)}
            required maxLength={80} placeholder="The iron temple" />
        </div>

        <div className="space-y-2">
          <Label htmlFor="gym-address">Address <span className="font-medium opacity-60">(optional)</span></Label>
          <Input id="gym-address" value={address} onChange={(e) => setAddress(e.target.value)}
            maxLength={300} placeholder="12 Sunflower Lane" />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-2">
            <Label htmlFor="gym-lat">Latitude</Label>
            <Input id="gym-lat" value={lat} onChange={(e) => setLat(e.target.value)}
              required inputMode="decimal" placeholder="18.5204" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="gym-lng">Longitude</Label>
            <Input id="gym-lng" value={lng} onChange={(e) => setLng(e.target.value)}
              required inputMode="decimal" placeholder="73.8567" />
          </div>
        </div>

        <React.Suspense fallback={<Skeleton className="h-64 w-full rounded-2xl" />}>
          <MapPicker
            latitude={point?.latitude ?? null}
            longitude={point?.longitude ?? null}
            radius={radius}
            accent={accent}
            fallback={fix}
            onPick={setPoint}
            className="h-64 w-full overflow-hidden rounded-2xl border"
          />
        </React.Suspense>
        <p className="-mt-2 text-xs text-pretty text-muted-foreground">
          {point
            ? 'Tap the map or drag the pin to move it. The circle is your fence.'
            : 'Tap the map to drop the pin - or type the coordinates above.'}
        </p>

        <Button type="button" variant="outline" className="w-full" onClick={useMyLocation} disabled={!fix}>
          {geoLoading ? <Loader2 className="animate-spin" /> : <Crosshair />}
          {fix ? `Use where I am now (±${formatDistance(fix.accuracy)})` : 'Waiting for your location…'}
        </Button>

        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-3">
            <Label htmlFor="gym-radius">
              <MapPin className="size-3.5" />
              Fence
            </Label>
            <output htmlFor="gym-radius" className="font-display text-lg leading-none font-bold tabular-nums">
              {formatDistance(radius)}
            </output>
          </div>

          <div className="flex items-center gap-2">
            <Nudge
              label="Shrink the fence by a metre"
              disabled={radius <= RADIUS_MIN}
              onNudge={() => setRadius((r) => clampRadius(r - 1))}
            >
              <Minus />
            </Nudge>

            <input
              id="gym-radius"
              type="range" min={RADIUS_MIN} max={RADIUS_MAX} step={1}
              value={radius}
              onChange={(e) => setRadius(clampRadius(Number(e.target.value)))}
              className="range-fence flex-1"
              // Paints the filled part of the track up to the current value.
              style={{ '--fill': `${((radius - RADIUS_MIN) / (RADIUS_MAX - RADIUS_MIN)) * 100}%` } as React.CSSProperties}
            />

            <Nudge
              label="Widen the fence by a metre"
              disabled={radius >= RADIUS_MAX}
              onNudge={() => setRadius((r) => clampRadius(r + 1))}
            >
              <Plus />
            </Nudge>
          </div>
          <p className="text-xs text-pretty text-muted-foreground">
            {radius <= 5
              ? 'Very strict. Phone GPS is usually only sure to 10–30 m, so this may refuse you even inside the building.'
              : radius <= 30
                ? 'A good balance - roughly the front of the building.'
                : 'Generous. The whole block will count.'}
          </p>
        </div>

        <div className="space-y-2">
          <Label>Colour</Label>
          <div className="flex gap-2">
            {ACCENTS.map((a) => (
              <button
                key={a} type="button" onClick={() => setAccent(a)}
                aria-label={a} aria-pressed={accent === a}
                className={cn(
                  'size-9 rounded-full transition-all',
                  accent === a ? 'ring-2 ring-foreground/70 ring-offset-2 ring-offset-card' : 'hover:scale-110',
                )}
                style={{ background: `var(--${a})` }}
              />
            ))}
          </div>
        </div>

        <DialogFooter>
          <Button type="submit" size="lg" disabled={busy} className="w-full sm:w-auto">
            {busy && <Loader2 className="animate-spin" />}
            {busy
              ? (gym ? 'Saving changes…' : 'Dropping the pin…')
              : (gym ? 'Save changes' : 'Drop the pin')}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * A step button for the fence slider. Holding it repeats, because nudging from
 * 2 m to 30 m one click at a time would be a chore.
 */
function Nudge({
  children, label, disabled, onNudge,
}: {
  children: React.ReactNode;
  label: string;
  disabled: boolean;
  onNudge: () => void;
}) {
  const timers = React.useRef<{ delay?: number; tick?: number }>({});

  // Named so it can unsubscribe itself without capturing a half-initialised
  // binding of the const it is assigned to.
  const stop = React.useCallback(function stopRepeat() {
    window.clearTimeout(timers.current.delay);
    window.clearInterval(timers.current.tick);
    timers.current = {};
    window.removeEventListener('pointerup', stopRepeat);
  }, []);

  React.useEffect(() => stop, [stop]);

  // Holding to a bound disables the button mid-press, and a disabled element
  // fires no pointerup -- so the release is caught on the window instead.
  React.useEffect(() => { if (disabled) stop(); }, [disabled, stop]);

  const start = () => {
    if (disabled) return;
    onNudge();
    window.addEventListener('pointerup', stop);
    timers.current.delay = window.setTimeout(() => {
      timers.current.tick = window.setInterval(onNudge, 80);
    }, 400);
  };

  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      aria-label={label}
      disabled={disabled}
      onPointerDown={start}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      className="shrink-0 rounded-full"
    >
      {children}
    </Button>
  );
}
