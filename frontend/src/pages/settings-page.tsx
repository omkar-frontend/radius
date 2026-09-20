import * as React from 'react';
import { BellRing, ChevronDown, Loader2, Share } from 'lucide-react';
import { toast } from 'sonner';
import { BreaksCard } from '@/components/breaks-card';
import { DataCard } from '@/components/data-card';
import { Saving } from '@/components/saving';
import { useTheme, type Theme } from '@/components/theme-provider';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { browserTimezone, useAuth } from '@/context/auth';
import { api, ApiError } from '@/lib/api';
import { disablePush, enablePush, readPushState, type PushState } from '@/lib/push';
import { cn } from '@/lib/utils';

const EMOJIS = ['🌿', '🌻', '🔥', '🐢', '🦊', '🌙', '⚡️', '🫧', '🍋', '🧊'];
const THEMES: { key: Theme; label: string; hint: string }[] = [
  { key: 'light', label: '☀️ Daylight', hint: 'warm paper' },
  { key: 'dark', label: '🌙 Dusk', hint: 'the same garden, dimmed' },
  { key: 'system', label: '💻 Automatic', hint: 'follow my device' },
];

export function SettingsPage() {
  const { profile, setProfile, user } = useAuth();
  const { theme, setTheme } = useTheme();

  const [name, setName] = React.useState(profile?.display_name ?? '');
  const [emoji, setEmoji] = React.useState(profile?.avatar_emoji ?? '🌿');
  const [goal, setGoal] = React.useState(profile?.weekly_goal ?? 5);
  /* Which button started the save, so only that one spins. Both call `save`. */
  const [busy, setBusy] = React.useState<'profile' | 'timezone' | null>(null);

  React.useEffect(() => {
    if (!profile) return;
    setName(profile.display_name);
    setEmoji(profile.avatar_emoji);
    setGoal(profile.weekly_goal);
  }, [profile]);

  const deviceTz = browserTimezone();
  // Compare the clocks, not the names: Asia/Calcutta and Asia/Kolkata are the
  // same zone, and nagging about an alias would be noise.
  const tzMismatch =
    profile != null &&
    profile.timezone !== deviceTz &&
    !sameClock(profile.timezone, deviceTz);

  const save = async (patch?: { timezone?: string }) => {
    setBusy(patch?.timezone ? 'timezone' : 'profile');
    try {
      const { profile: next } = await api.profile.update({
        displayName: name.trim() || undefined,
        avatarEmoji: emoji,
        weeklyGoal: goal,
        ...patch,
      });
      setProfile(next);
      toast.success('Saved 🌻');
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not save that.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      <header className="animate-rise">
        <h1 className="font-display text-4xl font-bold">Settings</h1>
        <p className="mt-1 text-muted-foreground">{user?.email}</p>
      </header>

      <Card className="animate-rise">
        <CardHeader>
          <CardTitle className="font-display">You</CardTitle>
          <CardDescription>How the app greets you.</CardDescription>
        </CardHeader>

        <div className="space-y-2">
          <Label htmlFor="display-name">Name</Label>
          <Input id="display-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
        </div>

        <div className="space-y-2">
          <Label>Your mark</Label>
          <div className="flex flex-wrap gap-2">
            {EMOJIS.map((e) => (
              <button
                key={e} type="button" onClick={() => setEmoji(e)}
                aria-label={e} aria-pressed={emoji === e}
                className={cn(
                  'grid size-11 place-items-center rounded-2xl bg-muted/60 text-xl transition-all hover:scale-105',
                  emoji === e && 'bg-card ring-2 ring-primary/60',
                )}
              >
                {e}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="goal">Days a week you're aiming for: {goal}</Label>
          <input
            id="goal" type="range" min={1} max={7} step={1}
            value={goal} onChange={(e) => setGoal(Number(e.target.value))}
            className="h-2 w-full cursor-pointer appearance-none rounded-full bg-muted accent-[var(--primary)]"
          />
          {/* This slider is the streak rule, not decoration - worth saying,
              since the number it produces is what forgives your rest days. */}
          <p className="text-xs text-pretty text-muted-foreground">
            {goal === 7
              ? 'Every day. Your streak breaks the first day you miss.'
              : `Your streak survives any week you manage ${goal} ${goal === 1 ? 'day' : 'days'} - so ${7 - goal} rest ${7 - goal === 1 ? 'day' : 'days'} a week ${7 - goal === 1 ? 'costs' : 'cost'} you nothing, and you don't have to pick which in advance.`}
          </p>
        </div>

        <Button onClick={() => void save()} disabled={busy !== null} className="w-fit">
          {busy === 'profile' && <Loader2 className="animate-spin" />}
          {busy === 'profile' ? 'Saving…' : 'Save'}
        </Button>
      </Card>

      <BreaksCard />

      <Card className="animate-rise" style={{ animationDelay: '0.05s' }}>
        <CardHeader>
          <CardTitle className="font-display">Light</CardTitle>
          <CardDescription>Automatic follows your device, and that's the default.</CardDescription>
        </CardHeader>
        <div className="grid gap-2 sm:grid-cols-3">
          {THEMES.map((t) => (
            <button
              key={t.key} type="button" onClick={() => setTheme(t.key)}
              className={cn(
                'rounded-2xl border-2 p-4 text-left transition-all hover:-translate-y-0.5',
                theme === t.key ? 'border-primary bg-card' : 'border-border bg-card/50',
              )}
            >
              <p className="font-bold">{t.label}</p>
              <p className="text-xs text-muted-foreground">{t.hint}</p>
            </button>
          ))}
        </div>
      </Card>

      <ReminderCard />

      <Card className="animate-rise" style={{ animationDelay: '0.15s' }}>
        <CardHeader>
          <CardTitle className="font-display">Time zone</CardTitle>
          <CardDescription>
            This decides which calendar day a check-in belongs to. One mark per day, in your own time.
          </CardDescription>
        </CardHeader>
        <p className="font-mono text-sm font-semibold">{profile?.timezone ?? 'UTC'}</p>
        {tzMismatch && (
          <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-butter/25 px-4 py-3">
            <p className="text-sm text-pretty">
              Your device says <strong>{deviceTz}</strong>. Travelling?
            </p>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void save({ timezone: deviceTz })}
              disabled={busy !== null}
            >
              {busy === 'timezone' && <Loader2 className="animate-spin" />}
              {busy === 'timezone' ? 'Switching…' : `Use ${deviceTz}`}
            </Button>
          </div>
        )}
      </Card>

      <DataCard />
    </div>
  );
}

/* -------------------------------------------------------------------------- */

/*
 * Grouped rather than a flat 0-23, because a native menu twenty-four rows long
 * is a scroll with no landmarks in it. The parts of day give the thumb
 * somewhere to aim, and put the hours anyone actually picks next to a heading
 * that says so. Night runs past midnight into the small hours on purpose -
 * 1 AM belongs to the night you are still in, not the morning after.
 */
const HOUR_GROUPS: { label: string; hours: number[] }[] = [
  { label: 'Evening', hours: [17, 18, 19, 20, 21] },
  { label: 'Night', hours: [22, 23, 0, 1, 2, 3, 4] },
  { label: 'Morning', hours: [5, 6, 7, 8, 9, 10, 11] },
  { label: 'Afternoon', hours: [12, 13, 14, 15, 16] },
];

/**
 * "8:00 PM" - spelled out, not handed to `toLocaleTimeString`.
 *
 * The locale version is right for prose you only read (see year-page), but this
 * is a control you set, and the 24-hour locales render it as a bare "20": legible
 * once you know, a beat of arithmetic every time you do not. The AM/PM is the
 * whole point of the label here, so it is never optional. The `:00` is there so
 * an hour reads as a time of day rather than a number in a list.
 */
function hourLabel(h: number) {
  return `${h % 12 === 0 ? 12 : h % 12}:00 ${h < 12 ? 'AM' : 'PM'}`;
}

/**
 * The evening nudge.
 *
 * Two separate things are being set here, and the copy has to keep them
 * straight: the *hour* belongs to the account (it is read in the profile's
 * timezone by the sender), while the *subscription* belongs to this browser on
 * this device. Turning the switch off only silences the device you are on.
 */
function ReminderCard() {
  const { profile, setProfile } = useAuth();
  const [push, setPush] = React.useState<PushState | null>(null);
  /** Which control is in flight, so the spinner can sit next to that one. */
  const [pending, setPending] = React.useState<'switch' | 'hour' | null>(null);

  /*
   * Both controls below are bound to server state, and server state only moves
   * when the round trip lands. Bound straight to it, the switch sits still for
   * the several seconds a subscribe takes and the hour menu visibly snaps back
   * to the old hour before jumping forward -- which reads as "it didn't work".
   * These hold what the user just asked for until the truth catches up, and
   * clear to reveal the real value whether it saved or failed.
   */
  const [wantedOn, setWantedOn] = React.useState<boolean | null>(null);
  const [wantedHour, setWantedHour] = React.useState<number | null>(null);

  // Returns the promise so `toggle` can wait for it -- see the note in its
  // `finally`. Kept as a chain rather than an async body because the compiler
  // reads an awaited setState in an effect as a cascading render.
  const refresh = React.useCallback(
    () => readPushState().then(setPush).catch(() => setPush(null)),
    [],
  );

  React.useEffect(() => { void refresh(); }, [refresh]);

  const toggle = async (on: boolean) => {
    setWantedOn(on);
    setPending('switch');
    // One toast that keeps being rewritten, so the stages replace each other
    // instead of stacking up four deep.
    const id = toast.loading(on ? 'Turning nudges on…' : 'Turning nudges off…');
    try {
      if (on) {
        await enablePush((step) => toast.loading(step, { id }));
        const { profile: next } = await api.profile.update({ reminderEnabled: true });
        setProfile(next);
        toast.success('This device will be nudged 🔔', { id });
      } else {
        await disablePush((step) => toast.loading(step, { id }));
        const { profile: next } = await api.profile.update({ reminderEnabled: false });
        setProfile(next);
        toast.success('Nudges off.', { id });
      }
    } catch (err) {
      toast.error(
        err instanceof ApiError || err instanceof Error ? err.message : 'Could not change that.',
        { id },
      );
    } finally {
      // Read the device back *before* letting go of the optimistic value --
      // `subscribed` comes from the browser, not the profile, so clearing first
      // would flick the switch back for a frame.
      await refresh();
      setPending(null);
      setWantedOn(null);
    }
  };

  const setHour = async (hour: number) => {
    setWantedHour(hour);
    setPending('hour');
    try {
      const { profile: next } = await api.profile.update({ reminderHour: hour });
      setProfile(next);
      toast.success(`Nudge moved to ${hourLabel(hour)}.`);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not save that.');
    } finally {
      setPending(null);
      setWantedHour(null);
    }
  };

  const busy = pending !== null;
  const on = wantedOn ?? (!!push?.subscribed && !!profile?.reminder_enabled);
  const hour = wantedHour ?? profile?.reminder_hour ?? 20;

  return (
    <Card className="animate-rise" style={{ animationDelay: '0.1s' }}>
      <CardHeader>
        <CardTitle className="font-display">Evening nudge</CardTitle>
        <CardDescription className="text-pretty">
          A notification if the day is still unmarked by the hour you pick - read in your own
          time zone, so it follows you around.
        </CardDescription>
      </CardHeader>

      {push?.support === 'needs-install' ? (
        <div className="flex gap-3 rounded-2xl bg-butter/25 px-4 py-3 text-sm text-pretty">
          <Share className="mt-0.5 size-4 shrink-0" />
          <span>
            On iPhone, notifications only work once this is on your Home Screen. Tap
            <strong> Share</strong>, then <strong>Add to Home Screen</strong>, and open it from
            there - this setting will be waiting.
          </span>
        </div>
      ) : push?.support === 'unsupported' ? (
        <p className="rounded-2xl bg-muted/60 px-4 py-3 text-sm text-pretty text-muted-foreground">
          This browser cannot do notifications. Try it on your phone.
        </p>
      ) : (
        <>
          <Label className="flex cursor-pointer items-center justify-between gap-4 text-sm font-semibold">
            <span className="flex items-center gap-2">
              <BellRing className="size-4" /> Nudge me on this device
            </span>
            <span className="flex shrink-0 items-center gap-2">
              {pending === 'switch' && (
                <Saving label={on ? 'Turning on…' : 'Turning off…'} />
              )}
              <Switch checked={on} disabled={busy} onCheckedChange={(v) => void toggle(v)} />
            </span>
          </Label>

          {push?.permission === 'denied' && (
            <p className="text-xs text-pretty text-muted-foreground">
              Notifications are blocked for this app in your browser settings - the switch cannot
              turn itself back on until you allow them there.
            </p>
          )}

          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="reminder-hour" className="text-sm font-semibold">At</Label>
            <span className="flex shrink-0 items-center gap-2">
              {pending === 'hour' && <Saving />}
              {/* `relative` so the chevron below can be parked against the right
                  edge. The width is fixed rather than fit-to-content: browsers
                  disagree about whether a select sizes to its widest option or
                  its current one, and either way the row would twitch every time
                  the hour changed width ("9:00 PM" -> "12:00 AM"). */}
              <span className="relative shrink-0">
                <select
                  id="reminder-hour"
                  value={hour}
                  disabled={busy}
                  onChange={(e) => void setHour(Number(e.target.value))}
                  className={cn(
                    // `appearance-none` drops the platform's own arrow - on macOS a
                    // cramped blue tab hard against the edge - and `pr-10` reserves
                    // the lane the chevron sits in. The rest is Input's own shape,
                    // since this is a field on the same card and reads as one.
                    'h-10 w-[8.5rem] cursor-pointer appearance-none rounded-2xl border-2 border-input',
                    'bg-card/70 py-2 pr-10 pl-4 text-sm font-semibold shadow-sm',
                    'outline-none transition-[color,box-shadow,border-color] hover:border-ring/50',
                    'focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/35',
                    'disabled:cursor-not-allowed disabled:opacity-60',
                  )}
                >
                  {HOUR_GROUPS.map((g) => (
                    <optgroup key={g.label} label={g.label}>
                      {g.hours.map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
                    </optgroup>
                  ))}
                </select>
                {/* Purely decorative, and `pointer-events-none` keeps it that
                    way: a click that lands on the chevron still opens the menu
                    underneath it. */}
                <ChevronDown
                  aria-hidden
                  className="pointer-events-none absolute top-1/2 right-3.5 size-4 -translate-y-1/2 text-muted-foreground"
                />
              </span>
            </span>
          </div>

          {/* Said out loud because a nudge that does not arrive on a Sunday is
              indistinguishable from a broken one. See 12_smart_nudge.sql and
              13_nudge_kinds.sql. */}
          <p className="text-xs text-pretty text-muted-foreground">
            At most one a day, on the devices you have switched on. Nothing is sent on a day you
            have already marked, on a break, or on a weekday you have never trained on - except a
            Monday summary of last week, and a heads up the day before a break ends.
          </p>
        </>
      )}
    </Card>
  );
}

/** True when two IANA zone names currently read the same wall-clock time. */
function sameClock(a: string, b: string) {
  const at = (tz: string) => {
    try {
      return new Date().toLocaleString('en-CA', { timeZone: tz, dateStyle: 'short', timeStyle: 'short' });
    } catch {
      return tz; // unknown zone name - treat it as its own clock
    }
  };
  return at(a) === at(b);
}
