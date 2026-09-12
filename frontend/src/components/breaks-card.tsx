import * as React from 'react';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';
import type { Pause, PauseReason } from '@/lib/types';

const REASONS: { key: PauseReason; emoji: string; label: string }[] = [
  { key: 'holiday', emoji: '🏖', label: 'Away' },
  { key: 'injured', emoji: '🩹', label: 'Injured' },
  { key: 'ill', emoji: '🤒', label: 'Ill' },
  { key: 'other', emoji: '🌙', label: 'Other' },
];

const today = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD, local

function pretty(iso: string) {
  return new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, {
    day: 'numeric', month: 'short',
  });
}

function nights(a: string, b: string) {
  const days = Math.round(
    (new Date(`${b}T12:00:00`).getTime() - new Date(`${a}T12:00:00`).getTime()) / 86_400_000,
  ) + 1;
  return `${days} ${days === 1 ? 'day' : 'days'}`;
}

/**
 * Declare time off.
 *
 * Nothing in the data distinguishes a holiday from giving up — two quiet weeks
 * look identical either way — so this is the one thing the app cannot infer and
 * has to be told. Weeks a break covers are skipped by the streak rather than
 * failed, and the evening reminder stays quiet through them.
 */
export function BreaksCard() {
  const [pauses, setPauses] = React.useState<Pause[] | null>(null);
  const [open, setOpen] = React.useState(false);
  const [from, setFrom] = React.useState(today());
  const [to, setTo] = React.useState(today());
  const [reason, setReason] = React.useState<PauseReason>('holiday');
  const [busy, setBusy] = React.useState(false);
  const [removing, setRemoving] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    try {
      setPauses((await api.pauses.list()).pauses);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not load your breaks.');
      setPauses([]);
    }
  }, []);

  React.useEffect(() => { void load(); }, [load]);

  const add = async () => {
    if (busy) return;
    if (to < from) {
      toast.error('The end date is before the start date.');
      return;
    }
    setBusy(true);
    try {
      await api.pauses.create({ startsOn: from, endsOn: to, reason });
      toast.success('Break saved — those weeks won’t count against you 🌙');
      setOpen(false);
      await load();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not save that.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    setRemoving(id);
    try {
      await api.pauses.remove(id);
      // Deleting a break puts those weeks back in front of the judge, which
      // can shorten a streak. Say so rather than letting the number move on
      // its own.
      toast('Break removed — those weeks count again.');
      await load();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not remove that.');
    } finally {
      setRemoving(null);
    }
  };

  const iso = today();
  const active = pauses?.find((p) => p.starts_on <= iso && p.ends_on >= iso) ?? null;

  return (
    <Card className="animate-rise" style={{ animationDelay: '0.1s' }}>
      <CardHeader>
        <CardTitle className="font-display">Breaks</CardTitle>
        <CardDescription>
          Holiday, injury, a bad flu. Tell the app and those weeks are skipped
          rather than counted against you — your streak picks up where it left off.
        </CardDescription>
      </CardHeader>

      {active && (
        <p className="flex items-center gap-2 rounded-2xl bg-sage/25 px-4 py-3 text-sm font-semibold">
          <span className="text-base leading-none">
            {REASONS.find((r) => r.key === active.reason)?.emoji ?? '🌙'}
          </span>
          You’re on a break until {pretty(active.ends_on)}. Nothing is counting.
        </p>
      )}

      {pauses === null ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : pauses.length === 0 ? (
        <p className="text-sm text-muted-foreground">No breaks yet.</p>
      ) : (
        <ul className="space-y-2">
          {pauses.map((p) => {
            const r = REASONS.find((x) => x.key === p.reason) ?? REASONS[3];
            const past = p.ends_on < iso;
            return (
              <li
                key={p.id}
                className={cn(
                  'flex items-center gap-3 rounded-2xl bg-muted/50 px-3 py-2 text-sm',
                  past && 'opacity-60',
                )}
              >
                <span className="text-base leading-none">{r.emoji}</span>
                <span className="min-w-0 flex-1">
                  <span className="font-bold">
                    {pretty(p.starts_on)} – {pretty(p.ends_on)}
                  </span>
                  <span className="ml-2 text-xs font-semibold text-muted-foreground">
                    {r.label} · {nights(p.starts_on, p.ends_on)}
                  </span>
                </span>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove the break from ${pretty(p.starts_on)}`}
                  disabled={removing === p.id}
                  onClick={() => void remove(p.id)}
                >
                  {removing === p.id ? <Loader2 className="animate-spin" /> : <Trash2 />}
                </Button>
              </li>
            );
          })}
        </ul>
      )}

      {open ? (
        <div className="space-y-3 border-t border-border/60 pt-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="break-from">From</Label>
              <Input
                id="break-from" type="date" value={from}
                onChange={(e) => {
                  setFrom(e.target.value);
                  // Keep the range valid as you type rather than waiting to
                  // scold you about it on save.
                  if (to < e.target.value) setTo(e.target.value);
                }}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="break-to">To</Label>
              <Input
                id="break-to" type="date" value={to} min={from}
                onChange={(e) => setTo(e.target.value)}
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {REASONS.map((r) => (
              <button
                key={r.key}
                type="button"
                onClick={() => setReason(r.key)}
                className={cn(
                  'flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold transition-all',
                  reason === r.key ? 'bg-card shadow-sm ring-2 ring-primary/50' : 'bg-muted/60 hover:bg-card',
                )}
              >
                <span className="text-base leading-none">{r.emoji}</span> {r.label}
              </button>
            ))}
          </div>

          <p className="text-xs text-muted-foreground">
            Both days included — {nights(from, to)}.
          </p>

          <div className="flex gap-2">
            <Button size="sm" onClick={() => void add()} disabled={busy}>
              {busy && <Loader2 className="animate-spin" />} {busy ? 'Saving…' : 'Save break'}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>Cancel</Button>
          </div>
        </div>
      ) : (
        <Button variant="outline" size="sm" className="w-fit" onClick={() => setOpen(true)}>
          <Plus /> Add a break
        </Button>
      )}
    </Card>
  );
}
