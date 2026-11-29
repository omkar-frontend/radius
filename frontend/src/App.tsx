import { Navigate, Route, Routes } from 'react-router-dom';
import { Toaster } from 'sonner';
import { AppShell } from '@/components/app-shell';
import { BlobField } from '@/components/art/blob-field';
import { useTheme } from '@/components/theme-provider';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useAuth } from '@/context/auth';
import { AuthPage } from '@/pages/auth-page';
import { JournalPage } from '@/pages/journal-page';
import { PlacesPage } from '@/pages/places-page';
import { SettingsPage } from '@/pages/settings-page';
import { TodayPage } from '@/pages/today-page';
import { YearPage } from '@/pages/year-page';

function Splash() {
  return (
    <div className="relative grid min-h-dvh place-items-center">
      <BlobField />
      <div className="flex flex-col items-center gap-3">
        <span className="animate-breathe text-6xl leading-none select-none">🌻</span>
        <p className="font-display text-lg font-semibold text-muted-foreground">warming up…</p>
      </div>
    </div>
  );
}

export default function App() {
  const { user, loading } = useAuth();
  const { resolved } = useTheme();

  return (
    <TooltipProvider>
      {loading ? (
        <Splash />
      ) : !user ? (
        <Routes>
          <Route path="*" element={<AuthPage />} />
        </Routes>
      ) : (
        <Routes>
          <Route element={<AppShell />}>
            <Route index element={<TodayPage />} />
            <Route path="places" element={<PlacesPage />} />
            <Route path="journal" element={<JournalPage />} />
            <Route path="year" element={<YearPage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      )}

      <Toaster
        theme={resolved}
        position="bottom-center"
        // Clear of the phone dock; --dock-clearance is 0 wherever there isn't one.
        offset={{ bottom: 'calc(24px + var(--dock-clearance))' }}
        mobileOffset={{ bottom: 'calc(16px + var(--dock-clearance))' }}
        toastOptions={{
          style: {
            borderRadius: '1.25rem',
            border: '1px solid var(--border)',
            background: 'var(--card)',
            color: 'var(--foreground)',
            fontFamily: 'var(--font-sans)',
            fontWeight: 600,
          },
        }}
      />
    </TooltipProvider>
  );
}
