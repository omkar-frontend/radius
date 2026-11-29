import { Laptop, Moon, Sun } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuLabel,
  DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useTheme, type Theme } from '@/components/theme-provider';
import { cn } from '@/lib/utils';

/** The theme choices themselves, shared by the header button and the phone account menu. */
export function ThemeOptions() {
  const { theme, setTheme } = useTheme();

  return (
    <>
      <DropdownMenuLabel>Light for me is…</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={theme} onValueChange={(v) => setTheme(v as Theme)}>
        <DropdownMenuRadioItem value="light">
          <Sun className="size-4" /> Daylight
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="dark">
          <Moon className="size-4" /> Dusk
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="system">
          <Laptop className="size-4" /> Whatever my device says
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
    </>
  );
}

export function ThemeToggle({ className }: { className?: string }) {
  const { resolved } = useTheme();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="icon" aria-label="Change theme" className={cn('relative overflow-hidden', className)}>
          <Sun
            className={`size-4 transition-all duration-500 ${
              resolved === 'dark' ? '-rotate-90 scale-0 opacity-0' : 'rotate-0 scale-100 opacity-100'
            }`}
          />
          <Moon
            className={`absolute size-4 transition-all duration-500 ${
              resolved === 'dark' ? 'rotate-0 scale-100 opacity-100' : 'rotate-90 scale-0 opacity-0'
            }`}
          />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <ThemeOptions />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
