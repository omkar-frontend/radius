import * as React from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useTheme, type Theme } from '@/components/theme-provider';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { browserTimezone, useAuth } from '@/context/auth';
import { api, ApiError } from '@/lib/api';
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

      <Card className="animate-rise" style={{ animationDelay: '0.1s' }}>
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
