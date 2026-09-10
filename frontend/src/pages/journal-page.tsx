import * as React from 'react';
import { Check, Loader2, PenLine } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { formatDistance } from '@/hooks/use-geolocation';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';
import type { AttendanceRow, Mood } from '@/lib/types';

const MOODS: { key: Mood; emoji: string; label: string }[] = [
  { key: 'great', emoji: '🤩', label: 'Great' },
  { key: 'good', emoji: '🙂', label: 'Good' },
  { key: 'okay', emoji: '😌', label: 'Okay' },
  { key: 'tired', emoji: '🥱', label: 'Tired' },
];

export function JournalPage() {
  const [rows, setRows] = React.useState<AttendanceRow[] | null>(null);
  const [editingId, setEditingId] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    try {
      setRows((await api.attendance.list({ limit: 180 })).attendance);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not open your journal.');
      setRows([]);
    }
  }, []);

  React.useEffect(() => { void load(); }, [load]);

  const byMonth = React.useMemo(() => {
    const groups = new Map<string, AttendanceRow[]>();
    for (const row of rows ?? []) {
      const key = row.attendance_date.slice(0, 7);
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    return [...groups.entries()];
  }, [rows]);

  return (
    <div className="space-y-7">
      <header className="animate-rise">
        <h1 className="font-display text-4xl font-bold">Journal</h1>
        <p className="mt-1 text-muted-foreground text-pretty">
          Every day you showed up, in your own words. Add a note whenever you feel like it.
        </p>
      </header>

      {rows === null ? (
        <div className="space-y-3">
          {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-24" />)}
        </div>
      ) : rows.length === 0 ? (
        <Card className="animate-rise items-center py-16 text-center">
          <span className="animate-sway text-5xl leading-none select-none">📖</span>
          <CardTitle className="font-display text-2xl">Blank pages</CardTitle>
          <CardDescription className="max-w-sm text-pretty">
            Your first check-in writes the first line. Nothing to do here until then.
          </CardDescription>
        </Card>
      ) : (
        byMonth.map(([monthKey, entries], gi) => (
          <section key={monthKey} className="animate-rise space-y-3" style={{ animationDelay: `${gi * 0.05}s` }}>
            <h2 className="font-display sticky top-24 z-10 w-fit rounded-full bg-card/80 px-4 py-1 text-lg font-semibold backdrop-blur">
              {new Date(`${monthKey}-01T12:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
              <span className="ml-2 text-sm font-bold text-muted-foreground">{entries.length}</span>
            </h2>

            <div className="space-y-3">
              {entries.map((row) => (
                <EntryCard
                  key={row.id}
                  row={row}
                  editing={editingId === row.id}
                  onEdit={() => setEditingId(editingId === row.id ? null : row.id)}
                  // Note and mood are the only editable fields, and we know
                  // what they were just set to -- so patch the row here rather
                  // than re-reading six months of journal to see one sentence.
                  onSaved={(patch) => {
                    setRows((prev) => prev?.map((r) => (r.id === row.id ? { ...r, ...patch } : r)) ?? prev);
                    setEditingId(null);
                  }}
                />
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}

function EntryCard({
  row, editing, onEdit, onSaved,
}: {
  row: AttendanceRow;
  editing: boolean;
  onEdit: () => void;
  onSaved: (patch: { note: string | null; mood: Mood | null }) => void;
}) {
  const [note, setNote] = React.useState(row.note ?? '');
  const [mood, setMood] = React.useState<Mood | null>(row.mood);
  const [busy, setBusy] = React.useState(false);

  const date = new Date(`${row.attendance_date}T12:00:00`);
  const accent = row.gyms?.accent ?? 'peach';

  const save = async () => {
    if (busy) return;
    setBusy(true);
    const patch = { note: note.trim() || null, mood };
    try {
      await api.attendance.amend(row.id, patch);
      toast('Saved 🌿');
      onSaved(patch);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not save that.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      className="gap-3 p-5"
      style={{ background: `color-mix(in oklab, var(--${accent}) 12%, var(--card))` }}
    >
      <div className="flex items-start gap-4">
        <div className="grid size-14 shrink-0 place-items-center rounded-2xl bg-card/70 text-center leading-none">
          <div>
            <p className="font-display text-xl font-bold">{date.getDate()}</p>
            <p className="text-[10px] font-bold text-muted-foreground uppercase">
              {date.toLocaleDateString(undefined, { weekday: 'short' })}
            </p>
          </div>
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle className="text-base">{row.gyms?.name ?? 'Somewhere'}</CardTitle>
            {row.mood && (
              <span className="text-lg leading-none" title={row.mood}>
                {MOODS.find((m) => m.key === row.mood)?.emoji}
              </span>
            )}
          </div>
          <p className="text-xs font-semibold text-muted-foreground">
            {new Date(row.checked_in_at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
            {' · '}{formatDistance(row.distance_meters)} from the centre
            {row.accuracy_meters != null && ` · ±${formatDistance(row.accuracy_meters)}`}
          </p>

          {!editing && row.note && (
            <p className="mt-2 text-sm text-pretty italic">“{row.note}”</p>
          )}
        </div>

        <Button variant="ghost" size="icon-sm" onClick={onEdit} aria-label="Add a note">
          {editing ? <Check /> : <PenLine />}
        </Button>
      </div>

      {editing && (
        <div className="space-y-3 border-t border-border/60 pt-3">
          <div className="flex flex-wrap gap-2">
            {MOODS.map((m) => (
              <button
                key={m.key}
                type="button"
                onClick={() => setMood(mood === m.key ? null : m.key)}
                className={cn(
                  'flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold transition-all',
                  mood === m.key ? 'bg-card shadow-sm ring-2 ring-primary/50' : 'bg-card/50 hover:bg-card',
                )}
              >
                <span className="text-base leading-none">{m.emoji}</span> {m.label}
              </button>
            ))}
          </div>

          <Textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={280}
            placeholder="Legs. Again. Regret is temporary…"
          />

          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-muted-foreground">{note.length}/280</span>
            <div className="flex gap-2">
              <Button variant="ghost" size="sm" onClick={onEdit}>Cancel</Button>
              <Button size="sm" onClick={save} disabled={busy}>
                {busy && <Loader2 className="animate-spin" />} {busy ? 'Saving…' : 'Save'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}
