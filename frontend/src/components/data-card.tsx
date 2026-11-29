import * as React from 'react';
import { Download, Loader2, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/context/auth';
import { api, ApiError } from '@/lib/api';
import { attendanceCsv, download, exportName } from '@/lib/export';

/**
 * Take your data with you, or take it away entirely.
 *
 * Both halves read from the same place - one endpoint that returns everything
 * under the caller's own token - so the export cannot quietly omit a table the
 * deletion would still remove.
 */
export function DataCard() {
  const { signOut } = useAuth();
  const [busy, setBusy] = React.useState<'csv' | 'json' | null>(null);

  const save = async (format: 'csv' | 'json') => {
    setBusy(format);
    try {
      const bundle = await api.exportAll();
      if (format === 'csv') {
        download(exportName('csv'), attendanceCsv(bundle), 'text/csv;charset=utf-8');
        toast.success(`${bundle.attendance.length} visits saved 📄`);
      } else {
        download(exportName('json'), JSON.stringify(bundle, null, 2), 'application/json');
        toast.success('Everything saved 📦');
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not build the file.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <Card className="animate-rise" style={{ animationDelay: '0.2s' }}>
        <CardHeader>
          <CardTitle className="font-display">Your data</CardTitle>
          <CardDescription className="text-pretty">
            Every check-in, place and break, in a file you keep. The CSV is the log
            alone, for a spreadsheet; the JSON is all of it.
          </CardDescription>
        </CardHeader>

        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => void save('csv')} disabled={busy !== null}>
            {busy === 'csv' ? <Loader2 className="animate-spin" /> : <Download />}
            {busy === 'csv' ? 'Building…' : 'Download CSV'}
          </Button>
          <Button variant="outline" onClick={() => void save('json')} disabled={busy !== null}>
            {busy === 'json' ? <Loader2 className="animate-spin" /> : <Download />}
            {busy === 'json' ? 'Building…' : 'Download JSON'}
          </Button>
        </div>
      </Card>

      <DangerCard onGone={signOut} />
    </>
  );
}

/* -------------------------------------------------------------------------- */

const CONFIRM = 'delete';

/** Off for now; the API refuses it too. The reason is in profile.routes.js. */
const ACCOUNT_DELETION_ENABLED: boolean = false;

/**
 * Leaving.
 *
 * Typed confirmation rather than a second "are you sure": this is the one
 * action in the app that cannot be undone by any means, including by us, and a
 * button you can hit twice by reflex is not enough of a gate. The word is shown
 * rather than guessed at, because a puzzle is not the same thing as consent.
 */
function DangerCard({ onGone }: { onGone: (scope?: 'global' | 'local') => Promise<void> }) {
  const [typed, setTyped] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [open, setOpen] = React.useState(false);

  const erase = async () => {
    setBusy(true);
    try {
      await api.profile.erase();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not delete the account.');
      setBusy(false);
      setOpen(false);
      return;
    }

    // Past this line the account is gone, so nothing below may report failure.
    // The session outlives it -- the browser is still holding a token for a
    // user that no longer exists -- and signing out talks to a server that has
    // every right to reject that token now. If it does, drop the session
    // locally and reload; what must not happen is "could not delete your
    // account" appearing after the account has been deleted.
    toast('Your account is gone. Take care 🌙');
    try {
      await onGone('local');
    } catch {
      window.location.replace('/');
    }
  };

  return (
    <Card className="animate-rise border-destructive/30" style={{ animationDelay: '0.25s' }}>
      <CardHeader>
        <CardTitle className="font-display flex items-center gap-2">
          <TriangleAlert className="size-4 text-destructive" /> Delete account
        </CardTitle>
        <CardDescription className="text-pretty">
          {ACCOUNT_DELETION_ENABLED
            ? 'Removes your profile, your places, every check-in and every break, and the sign-in itself. It cannot be undone - not by you and not by us. Download your data first if you want to keep it.'
            : 'Deleting your account is switched off for now. You can still download your data above.'}
        </CardDescription>
      </CardHeader>

      <AlertDialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) setTyped(''); }}>
        <AlertDialogTrigger asChild>
          <Button
            variant="outline"
            className="w-fit border-destructive/40 text-destructive hover:bg-destructive/10"
            disabled={!ACCOUNT_DELETION_ENABLED}
          >
            Delete my account
          </Button>
        </AlertDialogTrigger>

        <AlertDialogContent>
          <AlertDialogTitle>Delete your account?</AlertDialogTitle>
          <AlertDialogDescription>
            Everything goes, permanently. Type <strong>{CONFIRM}</strong> below to confirm.
          </AlertDialogDescription>

          <div className="space-y-2">
            <Label htmlFor="confirm-delete" className="sr-only">Type {CONFIRM} to confirm</Label>
            <Input
              id="confirm-delete"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={CONFIRM}
              autoComplete="off"
              disabled={busy}
            />
          </div>

          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Keep my account</AlertDialogCancel>
            <Button
              variant="outline"
              className="border-destructive/40 text-destructive hover:bg-destructive/10"
              disabled={busy || typed.trim().toLowerCase() !== CONFIRM}
              onClick={() => void erase()}
            >
              {busy && <Loader2 className="animate-spin" />}
              {busy ? 'Deleting…' : 'Delete everything'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
