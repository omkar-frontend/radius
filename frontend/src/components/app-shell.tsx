import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { BookHeart, CalendarRange, LogOut, MapPin, Settings, Sun } from 'lucide-react';
import { toast } from 'sonner';
import { BlobField } from '@/components/art/blob-field';
import { ThemeToggle } from '@/components/theme-toggle';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useAuth } from '@/context/auth';
import { cn } from '@/lib/utils';

const NAV = [
  { to: '/', label: 'Today', icon: Sun, end: true },
  { to: '/places', label: 'Places', icon: MapPin, end: false },
  { to: '/journal', label: 'Journal', icon: BookHeart, end: false },
  { to: '/year', label: 'Year', icon: CalendarRange, end: false },
];

export function AppShell() {
  const { profile, user, signOut } = useAuth();
  const navigate = useNavigate();

  const handleLogout = async () => {
    await signOut();
    toast('See you soon 🌙');
    navigate('/');
  };

  return (
    <div className="relative min-h-dvh">
      <BlobField />

      <header className="sticky top-0 z-40 px-4 pt-4">
        <div className="card-soft mx-auto flex max-w-5xl items-center gap-2 rounded-full px-2 py-2 sm:gap-3 sm:px-3">
          <NavLink to="/" className="flex shrink-0 items-center gap-2 pr-0 pl-1 sm:pr-1 sm:pl-2">
            <span className="animate-sway text-xl leading-none select-none">🌻</span>
            <span className="font-display hidden text-lg font-semibold tracking-tight sm:block">
              ra<span className="text-primary">dius</span>
            </span>
          </NavLink>

          <nav className="bg-muted/60 mx-auto flex items-center gap-0.5 rounded-full p-0.5 sm:gap-1 sm:p-1">
            {NAV.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  cn(
                    'flex items-center justify-center gap-1.5 rounded-full font-bold transition-all',
                    // Without its label a nav item is just an icon, and a squat
                    // pill around one reads as smaller than the round buttons
                    // beside it. On phones it becomes a circle of its own, the
                    // same shape and weight as those; the label and the wider
                    // pill come back as soon as there is room for them.
                    'size-9 sm:size-auto sm:px-3.5 sm:py-1.5 sm:text-sm',
                    isActive
                      ? 'bg-card text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground',
                  )
                }
              >
                <Icon className="size-[1.15rem] sm:size-4" />
                <span className="hidden sm:inline">{label}</span>
              </NavLink>
            ))}
          </nav>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <ThemeToggle />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="Your account"
                  className="text-lg"
                >
                  {profile?.avatar_emoji ?? '🌿'}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-52">
                <DropdownMenuLabel className="truncate normal-case">
                  {profile?.display_name ?? 'Friend'}
                  <span className="block truncate text-[11px] font-medium opacity-70">{user?.email}</span>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => navigate('/settings')}>
                  <Settings /> Settings
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={handleLogout}>
                  <LogOut /> Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl px-4 pt-8 pb-24">
        <Outlet />
      </main>

      <footer className="pb-8 text-center text-xs font-semibold text-muted-foreground/60">
        move gently, show up often 🌿
      </footer>
    </div>
  );
}
