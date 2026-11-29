import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { BookHeart, CalendarRange, LogOut, MapPin, Settings, Sun } from 'lucide-react';
import { toast } from 'sonner';
import { BlobField } from '@/components/art/blob-field';
import { ThemeOptions, ThemeToggle } from '@/components/theme-toggle';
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

/**
 * The phone's navigation: a pill floating in thumb reach. The header cannot
 * hold four labelled tabs next to everything else below `sm`, and unlabelled
 * ones were a row of lookalike icons. Its height is --dock-height in
 * index.css, which page padding and toasts also use to stay clear of it.
 */
function Dock() {
  return (
    <nav
      aria-label="Main"
      data-dock
      className="pointer-events-none fixed inset-x-0 bottom-0 z-40 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:hidden"
    >
      <div className="card-soft pointer-events-auto mx-auto grid h-(--dock-height) max-w-sm grid-cols-4 gap-1 rounded-full p-1.5">
        {NAV.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              cn(
                'flex flex-col items-center justify-center gap-0.5 rounded-full text-[11px] font-bold transition-colors',
                'outline-none focus-visible:ring-[3px] focus-visible:ring-ring/45',
                isActive
                  ? 'bg-primary/18 text-foreground [&_svg]:text-primary'
                  : 'text-muted-foreground',
              )
            }
          >
            <Icon className="size-5" aria-hidden />
            {label}
          </NavLink>
        ))}
      </div>
    </nav>
  );
}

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
        <div className="card-soft mx-auto flex max-w-5xl items-center gap-2 rounded-full px-2 py-1.5 sm:gap-3 sm:px-3 sm:py-2">
          <NavLink to="/" className="flex min-h-11 shrink-0 items-center gap-2 pr-1 pl-2 sm:min-h-0">
            <span className="animate-sway text-xl leading-none select-none">🌻</span>
            <span className="font-display text-lg font-semibold tracking-tight">
              ra<span className="text-primary">dius</span>
            </span>
          </NavLink>

          <nav aria-label="Main" className="bg-muted/60 mx-auto hidden items-center gap-1 rounded-full p-1 sm:flex">
            {NAV.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  cn(
                    'flex items-center justify-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-bold transition-all',
                    isActive
                      ? 'bg-card text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground',
                  )
                }
              >
                <Icon className="size-4" />
                {label}
              </NavLink>
            ))}
          </nav>

          <div className="ml-auto flex shrink-0 items-center gap-2 sm:ml-0">
            <ThemeToggle className="hidden sm:inline-flex" />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="Your account"
                  className="size-11 text-lg sm:size-10"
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
                {/* Phones have no theme button in the header; it lives here. */}
                <div className="sm:hidden">
                  <DropdownMenuSeparator />
                  <ThemeOptions />
                  <DropdownMenuSeparator />
                </div>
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

      <footer className="pb-[calc(2rem+var(--dock-clearance))] text-center text-xs font-semibold text-muted-foreground/60">
        move gently, show up often 🌿
      </footer>

      <Dock />
    </div>
  );
}
