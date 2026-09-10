import * as React from 'react';
import { BellRing, Loader2, Share } from 'lucide-react';
import { toast } from 'sonner';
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
  const [busy, setBusy] = React.useState(false);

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
    setBusy(true);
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
      setBusy(false);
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
        </div>

        <Button onClick={() => void save()} disabled={busy} className="w-fit">
          {busy && <Loader2 className="animate-spin" />} Save
        </Button>
      </Card>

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
            <Button size="sm" variant="outline" onClick={() => void save({ timezone: deviceTz })} disabled={busy}>
              Use {deviceTz}
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}

/* -------------------------------------------------------------------------- */

const HOURS = Array.from({ length: 24 }, (_, h) => h);

function hourLabel(h: number) {
  return new Date(2000, 0, 1, h).toLocaleTimeString(undefined, { hour: 'numeric' });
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
  const [busy, setBusy] = React.useState(false);

  const refresh = React.useCallback(() => {
    void readPushState().then(setPush).catch(() => setPush(null));
  }, []);

  React.useEffect(refresh, [refresh]);

  const toggle = async (on: boolean) => {
    setBusy(true);
    try {
      if (on) {
        await enablePush();
        const { profile: next } = await api.profile.update({ reminderEnabled: true });
        setProfile(next);
        toast.success('This device will be nudged 🔔');
      } else {
        await disablePush();
        const { profile: next } = await api.profile.update({ reminderEnabled: false });
        setProfile(next);
        toast('Nudges off.');
      }
    } catch (err) {
      toast.error(err instanceof ApiError || err instanceof Error ? err.message : 'Could not change that.');
    } finally {
      setBusy(false);
      refresh();
    }
  };

  const setHour = async (hour: number) => {
    setBusy(true);
    try {
      const { profile: next } = await api.profile.update({ reminderHour: hour });
      setProfile(next);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not save that.');
    } finally {
      setBusy(false);
    }
  };

  const on = !!push?.subscribed && !!profile?.reminder_enabled;

  return (
    <Card className="animate-rise" style={{ animationDelay: '0.1s' }}>
      <CardHeader>
        <CardTitle className="font-display">Evening nudge</CardTitle>
        <CardDescription className="text-pretty">
          A notification if the day is still unmarked by the hour you pick — read in your own
          time zone, so it follows you around.
        </CardDescription>
      </CardHeader>

      {push?.support === 'needs-install' ? (
        <div className="flex gap-3 rounded-2xl bg-butter/25 px-4 py-3 text-sm text-pretty">
          <Share className="mt-0.5 size-4 shrink-0" />
          <span>
            On iPhone, notifications only work once this is on your Home Screen. Tap
            <strong> Share</strong>, then <strong>Add to Home Screen</strong>, and open it from
            there — this setting will be waiting.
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
            <Switch checked={on} disabled={busy} onCheckedChange={(v) => void toggle(v)} />
          </Label>

          {push?.permission === 'denied' && (
            <p className="text-xs text-pretty text-muted-foreground">
              Notifications are blocked for this app in your browser settings — the switch cannot
              turn itself back on until you allow them there.
            </p>
          )}

          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="reminder-hour" className="text-sm font-semibold">At</Label>
            <select
              id="reminder-hour"
              value={profile?.reminder_hour ?? 20}
              disabled={busy}
              onChange={(e) => void setHour(Number(e.target.value))}
              className="h-10 rounded-xl border border-border bg-card px-3 text-sm font-semibold"
            >
              {HOURS.map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
            </select>
          </div>

          <p className="text-xs text-pretty text-muted-foreground">
            Only devices you have switched on get nudged, and nothing is sent on a day you have
            already marked.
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
      return tz; // unknown zone name — treat it as its own clock
    }
  };
  return at(a) === at(b);
}
